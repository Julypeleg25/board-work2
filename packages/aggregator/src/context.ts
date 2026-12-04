import type { Pool, PoolClient } from 'pg';
import { insertChangeLog, type ChangeLogRow } from './change-log';
import { syncFlat, type SyncResult } from './flat-writer';
import { hashOf, type PartName } from './parts';

export type Fields = Record<string, unknown>;

export interface StateChange {
  id: string;
  status: 'new' | 'deleted' | 'changed' | 'same';
  current?: Fields;
  previous?: Fields;
}

export interface AggregatorStats {
  batches: number;
  monitorRows: number;
  eaglesExamined: number;
  flatRowsWritten: number;
  changeLogRows: number;
  errors: number;
  lastBatchMs: number;
  busyMs: number;
}

export const newStats = (): AggregatorStats => ({
  batches: 0,
  monitorRows: 0,
  eaglesExamined: 0,
  flatRowsWritten: 0,
  changeLogRows: 0,
  errors: 0,
  lastBatchMs: 0,
  busyMs: 0,
});

const RETRYABLE = new Set(['40P01', '40001', '55P03']);

/** Runs `work` in a READ COMMITTED transaction; retries deadlocks and lock timeouts. */
export async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const value = await work(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (attempt >= 3 || !RETRYABLE.has((error as { code?: string }).code ?? '')) throw error;
    } finally {
      client.release();
    }
  }
}

/** What one aggregator needs to handle one batch of changed source ids. */
export class BatchContext {
  /** Applied together with the cursor in the batch's last transaction. */
  readonly pendingLogs: ChangeLogRow[] = [];
  private readonly pendingState: { entity: string; id: string; fields?: Fields }[] = [];

  constructor(
    readonly pool: Pool,
    private readonly ownParts: PartName[],
    private readonly seq: string | null,
    private readonly stats: AggregatorStats,
    private readonly chunkSize: number,
    private readonly logChanges = true,
  ) {}

  async ids(sql: string, params: unknown[]): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(sql, params);
    return rows.map((row) => row.id);
  }

  /** Rows of (key, id) grouped by key. */
  async pairs(sql: string, params: unknown[]): Promise<Map<string, string[]>> {
    const grouped = new Map<string, string[]>();
    const { rows } = await this.pool.query<{ key: string; id: string }>(sql, params);
    for (const row of rows) {
      const list = grouped.get(row.key);
      if (list) list.push(row.id);
      else grouped.set(row.key, [row.id]);
    }
    return grouped;
  }

  /** Recomputes parts of the flat rows of these eagles, one transaction per chunk. */
  async syncFlat(eagleIds: Iterable<string>, parts: PartName[]): Promise<SyncResult> {
    const ids = [...new Set(eagleIds)].sort();
    const total: SyncResult = { examined: 0, inserted: [], updated: [], deleted: [], present: [], changeLogRows: 0 };
    for (let offset = 0; offset < ids.length; offset += this.chunkSize) {
      const chunk = ids.slice(offset, offset + this.chunkSize);
      const result = await inTransaction(this.pool, (client) =>
        syncFlat(client, chunk, { parts, ownParts: this.ownParts, seq: this.seq, log: this.logChanges }),
      );
      total.examined += result.examined;
      total.inserted.push(...result.inserted);
      total.updated.push(...result.updated);
      total.deleted.push(...result.deleted);
      total.present.push(...result.present);
      total.changeLogRows += result.changeLogRows;
    }
    this.stats.eaglesExamined += total.examined;
    this.stats.flatRowsWritten += total.inserted.length + total.updated.length + total.deleted.length;
    this.stats.changeLogRows += total.changeLogRows;
    return total;
  }

  log(...rows: ChangeLogRow[]): void {
    this.pendingLogs.push(...rows);
  }

  /**
   * Compares the relevant fields of source entities with what this aggregator saw last time. `select` returns
   * (id, fields) and is filtered by id here. The new state is stored when the batch completes.
   */
  async diffState(entity: string, ids: string[], select: string): Promise<StateChange[]> {
    if (!ids.length) return [];
    const current = new Map<string, Fields>();
    for (const row of (
      await this.pool.query<{ id: string; fields: Fields }>(`${select} WHERE id = ANY($1::text[])`, [ids])
    ).rows)
      current.set(row.id, row.fields);
    const previous = new Map<string, { hash: string; fields: Fields }>();
    for (const row of (
      await this.pool.query<{ id: string; hash: string; fields: Fields }>(
        'SELECT id, hash::text, fields FROM board.aggregator_entity_state WHERE entity = $1 AND id = ANY($2::text[])',
        [entity, ids],
      )
    ).rows)
      previous.set(row.id, row);
    const changes: StateChange[] = [];
    for (const id of new Set(ids)) {
      const now = current.get(id);
      const before = previous.get(id);
      if (!now && !before) continue;
      if (!now) {
        changes.push({ id, status: 'deleted', previous: before!.fields });
        this.pendingState.push({ entity, id });
      } else if (!before || before.hash !== hashOf(now)) {
        changes.push({ id, status: before ? 'changed' : 'new', current: now, previous: before?.fields });
        this.pendingState.push({ entity, id, fields: now });
      } else changes.push({ id, status: 'same', current: now, previous: before.fields });
    }
    return changes;
  }

  /** Writes the queued state and change-log rows; the caller stores its cursor in the same transaction. */
  async flush(client: PoolClient): Promise<void> {
    const upserts = this.pendingState.filter((state) => state.fields);
    const removals = this.pendingState.filter((state) => !state.fields);
    if (upserts.length)
      await client.query(
        `INSERT INTO board.aggregator_entity_state (entity, id, hash, fields)
         SELECT v.entity, v.id, v.hash, v.fields
           FROM jsonb_to_recordset($1::jsonb) AS v(entity text, id text, hash bigint, fields jsonb)
         ON CONFLICT (entity, id) DO UPDATE SET hash = EXCLUDED.hash, fields = EXCLUDED.fields`,
        [JSON.stringify(upserts.map((state) => ({ ...state, hash: hashOf(state.fields) })))],
      );
    for (const state of removals)
      await client.query('DELETE FROM board.aggregator_entity_state WHERE entity = $1 AND id = $2', [
        state.entity,
        state.id,
      ]);
    this.stats.changeLogRows += await insertChangeLog(client, this.pendingLogs);
  }
}
