import type { Pool } from 'pg';
import type { AggregatorDef } from './aggregators';
import { BatchContext, inTransaction, newStats, type AggregatorStats } from './context';
import { MonitorReader } from './monitor-reader';

export interface RunnerConfig {
  pollIntervalMs: number;
  /** A table without a twin is compared with its remembered state this often; twins are also re-checked this often. */
  fullCheckIntervalMs: number;
  monitorBatchSize: number;
  eagleChunkSize: number;
  gapGraceMs: number;
  /** A gap is given up on after this long even if an old transaction is still open. */
  gapMaxWaitMs: number;
}

interface Running {
  def: AggregatorDef;
  reader?: MonitorReader;
  stats: AggregatorStats;
  busy: boolean;
  seenDataversion?: string;
  lastCheckAt: number;
}

const log = (message: string, data?: unknown) =>
  console.log(`${new Date().toISOString()} [aggregator] ${message}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);

/**
 * Runs the aggregators. One query per tick reads every `<table>_sync.dataversion`; an aggregator whose dataversion
 * moved reads its monitor past its cursor and handles the changed ids. Aggregators run independently of each other.
 */
export class Runner {
  private readonly running: Running[];
  private stopped = false;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly pool: Pool,
    defs: AggregatorDef[],
    private readonly config: RunnerConfig,
  ) {
    this.running = defs.map((def) => ({
      def,
      reader: def.twin
        ? new MonitorReader(def.entity, def.twin.monitor, config.monitorBatchSize, config.gapGraceMs, config.gapMaxWaitMs)
        : undefined,
      stats: newStats(),
      busy: false,
      lastCheckAt: 0,
    }));
  }

  async start(): Promise<void> {
    for (const running of this.running) await running.reader?.load(this.pool);
    log('started', { entities: this.running.map((running) => running.def.entity), ...this.config });
    const tick = async () => {
      if (this.stopped) return;
      const startedAt = Date.now();
      await this.tick().catch((error) => log('tick failed', { error: String((error as Error).message) }));
      this.timer = setTimeout(tick, Math.max(0, this.config.pollIntervalMs - (Date.now() - startedAt)));
    };
    await tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    while (this.running.some((running) => running.busy)) await new Promise((resolve) => setTimeout(resolve, 20));
  }

  /** True when no aggregator is working and none has unread monitor rows. */
  async isIdle(): Promise<boolean> {
    if (this.running.some((running) => running.busy)) return false;
    const lag = await this.lag();
    return Object.values(lag).every((value) => value === 0);
  }

  async lag(): Promise<Record<string, number>> {
    const twins = this.running.filter((running) => running.reader);
    const { rows } = await this.pool.query<{ entity: string; id: string }>(
      twins
        .map((running) => `SELECT '${running.def.entity}' AS entity, coalesce(max(id), 0)::text AS id FROM ${running.def.twin!.monitor}`)
        .join(' UNION ALL '),
    );
    const end = new Map(rows.map((row) => [row.entity, Number(row.id)]));
    return Object.fromEntries(
      twins.map((running) => [running.def.entity, Math.max(0, end.get(running.def.entity)! - running.reader!.position)]),
    );
  }

  status(): Record<string, AggregatorStats & { cursor?: number; pendingGap?: boolean }> {
    return Object.fromEntries(
      this.running.map((running) => [
        running.def.entity,
        { ...running.stats, cursor: running.reader?.position, pendingGap: running.reader?.hasPendingGap },
      ]),
    );
  }

  private async tick(): Promise<void> {
    const twins = this.running.filter((running) => running.def.twin);
    const { rows } = await this.pool.query<{ entity: string; dataversion: string }>(
      twins
        .map((running) => `SELECT '${running.def.entity}' AS entity, dataversion::text AS dataversion FROM ${running.def.twin!.sync}`)
        .join(' UNION ALL '),
    );
    const dataversions = new Map(rows.map((row) => [row.entity, row.dataversion]));
    const now = Date.now();
    for (const running of this.running) {
      if (running.busy) continue;
      const dataversion = dataversions.get(running.def.entity);
      const due = now - running.lastCheckAt >= this.config.fullCheckIntervalMs;
      const moved = running.reader !== undefined && dataversion !== running.seenDataversion;
      if (!moved && !due && !running.reader?.hasPendingGap) continue;
      running.busy = true;
      running.lastCheckAt = now;
      this.drain(running, dataversion)
        .catch((error) => {
          running.stats.errors++;
          log('batch failed', { entity: running.def.entity, error: String((error as Error).message) });
        })
        .finally(() => (running.busy = false));
    }
  }

  /** Handles monitor rows until none are left. The dataversion was read before the monitor, so nothing is missed. */
  private async drain(running: Running, dataversion: string | undefined): Promise<void> {
    const { def, reader, stats } = running;
    if (!reader) {
      // No twin: compare every row of the table, and every remembered row, with the remembered state.
      const startedAt = Date.now();
      const context = new BatchContext(this.pool, def.ownParts, null, stats, this.config.eagleChunkSize);
      const ids = await context.ids(
        `SELECT id FROM (${def.stateSelect}) current_rows
         UNION SELECT id FROM board.aggregator_entity_state WHERE entity = $1`,
        [def.entity],
      );
      await def.handle(context, ids);
      await inTransaction(this.pool, (client) => context.flush(client));
      stats.lastBatchMs = Date.now() - startedAt;
      return;
    }
    while (!this.stopped) {
      const rows = await reader.read(this.pool);
      if (!rows.length) {
        // Nothing new, but a gap may have outlived its grace period: let the cursor move past it.
        if (reader.hasPendingGap) await inTransaction(this.pool, (client) => reader.commit(client, [], dataversion ?? null));
        break;
      }
      const startedAt = Date.now();
      const ids = [...new Set(rows.map((row) => row.rowId).filter((id): id is string => id !== null))];
      const seq = String(rows[rows.length - 1].id);
      const context = new BatchContext(this.pool, def.ownParts, seq, stats, this.config.eagleChunkSize);
      await def.handle(context, ids);
      await inTransaction(this.pool, async (client) => {
        await context.flush(client);
        await reader.commit(client, rows, dataversion ?? null);
      });
      stats.batches++;
      stats.monitorRows += rows.length;
      stats.lastBatchMs = Date.now() - startedAt;
      stats.busyMs += stats.lastBatchMs;
      if (rows.length < this.config.monitorBatchSize) break;
    }
    running.seenDataversion = dataversion;
  }
}
