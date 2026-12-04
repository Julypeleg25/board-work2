import type { Pool } from 'pg';
import type { AggregatorDef } from './aggregators';
import { insertChangeLog } from './change-log';
import { inTransaction, type Fields } from './context';
import { syncFlat } from './flat-writer';
import { currentMonitorEnd } from './monitor-reader';
import { ALL_PARTS, hashOf } from './parts';

const log = (message: string, data?: unknown) =>
  console.log(`${new Date().toISOString()} [aggregator] ${message}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);

const STATE_PAGE = 5000;

/** Remembers the relevant fields of every source entity an aggregator keeps state for. */
async function bootstrapState(pool: Pool, def: AggregatorDef): Promise<number> {
  await pool.query('DELETE FROM board.aggregator_entity_state WHERE entity = $1', [def.entity]);
  let lastId = '';
  let total = 0;
  for (;;) {
    const { rows } = await pool.query<{ id: string; fields: Fields }>(
      `SELECT * FROM (${def.stateSelect}) source_rows WHERE id > $1 ORDER BY id LIMIT ${STATE_PAGE}`,
      [lastId],
    );
    if (!rows.length) return total;
    await pool.query(
      `INSERT INTO board.aggregator_entity_state (entity, id, hash, fields)
       SELECT $2, v.id, v.hash, v.fields FROM jsonb_to_recordset($1::jsonb) AS v(id text, hash bigint, fields jsonb)
       ON CONFLICT (entity, id) DO UPDATE SET hash = EXCLUDED.hash, fields = EXCLUDED.fields`,
      [JSON.stringify(rows.map((row) => ({ ...row, hash: hashOf(row.fields) }))), def.entity],
    );
    total += rows.length;
    lastId = rows[rows.length - 1].id;
  }
}

export interface SweepResult {
  eagles: number;
  inserted: number;
  updated: number;
  deleted: number;
}

/**
 * Recomputes every part of every flat row and writes the ones whose hash differs. `dryRun` rolls each chunk back and
 * only counts: the number of stale rows.
 */
export async function sweep(
  pool: Pool,
  options: { chunkSize: number; workers: number; log: boolean; dryRun: boolean },
): Promise<SweepResult> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id::text AS id FROM herd.eagle UNION SELECT eagle_id FROM board.eagle_row ORDER BY 1`,
  );
  const ids = rows.map((row) => row.id);
  const result: SweepResult = { eagles: ids.length, inserted: 0, updated: 0, deleted: 0 };
  let next = 0;
  const worker = async () => {
    for (;;) {
      const offset = next;
      next += options.chunkSize;
      if (offset >= ids.length) return;
      const chunk = ids.slice(offset, offset + options.chunkSize);
      const sync = { parts: ALL_PARTS, ownParts: [], seq: null, log: options.log };
      if (options.dryRun) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
          const chunkResult = await syncFlat(client, chunk, sync);
          result.inserted += chunkResult.inserted.length;
          result.updated += chunkResult.updated.length;
          result.deleted += chunkResult.deleted.length;
        } finally {
          await client.query('ROLLBACK').catch(() => undefined);
          client.release();
        }
      } else {
        const chunkResult = await inTransaction(pool, (client) => syncFlat(client, chunk, sync));
        result.inserted += chunkResult.inserted.length;
        result.updated += chunkResult.updated.length;
        result.deleted += chunkResult.deleted.length;
      }
      if (offset % (options.chunkSize * 40) === 0) log('sweep progress', { done: offset, of: ids.length });
    }
  };
  await Promise.all(Array.from({ length: options.workers }, worker));
  return result;
}

/**
 * Initial build: positions every cursor at the current end of its monitor, remembers the entity state, then builds
 * the flat table. Run it with the aggregators stopped; changes made during the build are replayed when they start.
 */
export async function build(pool: Pool, defs: AggregatorDef[], chunkSize: number, workers: number): Promise<SweepResult> {
  for (const def of defs) {
    if (!def.twin) continue;
    await pool.query(
      `INSERT INTO board.aggregator_cursor (entity, monitor_id) VALUES ($1, $2)
       ON CONFLICT (entity) DO UPDATE SET monitor_id = EXCLUDED.monitor_id, dataversion = NULL, updated_at = now()`,
      [def.entity, await currentMonitorEnd(pool, def.twin.monitor)],
    );
  }
  for (const def of defs)
    if (def.stateSelect) log('state remembered', { entity: def.entity, rows: await bootstrapState(pool, def) });
  const result = await sweep(pool, { chunkSize, workers, log: false, dryRun: false });
  await inTransaction(pool, (client) =>
    insertChangeLog(client, [{ kind: 3, eagle_id: '0', operation: 'U', keys: ['entities:*'], impact: 2 }]),
  );
  await pool.query('ANALYZE board.eagle_row');
  log('build finished', result);
  return result;
}


