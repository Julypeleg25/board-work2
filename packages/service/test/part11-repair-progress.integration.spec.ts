import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_BOARD_UPDATE_BATCHES_PER_ROUND,
  BOARD_ROW_UPDATE_LOCK_KEY,
  BOARD_UPDATE_BATCH_SIZE,
  BoardDataUpdater,
} from '../src/database/refresh-queue/board-data-updater';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex(3);
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('Part 11 durable repair progress', () => {
  it('bounds slices per round, reports the remaining backlog and resumes without duplicate view events', async () => {
    const total = MAX_BOARD_UPDATE_BATCHES_PER_ROUND * BOARD_UPDATE_BATCH_SIZE + 201;
    const inserted = await db.raw<{ rows: { id: string }[] }>(
      `INSERT INTO board.queued_row_refresh
      (kind,eagle_ids,reason,source,log_card_change)
      SELECT 0,array_agg(i),'manual','round-budget',true FROM generate_series(10000,10000+?-1) i RETURNING id::text`,
      [total],
    );
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 1,
      statementTimeoutMs: 10000,
    });
    const id = inserted.rows[0].id;
    await worker.runOnce();
    const partial = await db('board.queued_row_refresh').where('id', id).first();
    expect(partial.processed_count).toBe(MAX_BOARD_UPDATE_BATCHES_PER_ROUND * BOARD_UPDATE_BATCH_SIZE);
    expect(partial.done_at).toBe(null);
    expect(worker.health()).toMatchObject({ pending: 1, repaired: 0 });
    await worker.runOnce();
    expect((await db('board.queued_row_refresh').where('id', id).first()).processed_count).toBe(total);
    expect(worker.health()).toMatchObject({ pending: 0, repaired: 1 });
    const journal = await db.raw<{ rows: { n: number; ids: number }[] }>(
      'SELECT count(*)::int AS n,count(DISTINCT eagle_id)::int AS ids FROM board.change_log WHERE eagle_id BETWEEN 10000 AND 10000+?-1 AND impact=2',
      [total],
    );
    expect(journal.rows[0]).toEqual({ n: total, ids: total });
  });

  it('resumes a committed SQL slice in a new worker without rewriting scope or losing view-only events', async () => {
    const inserted = await db.raw<{ rows: { id: string }[] }>(`INSERT INTO board.queued_row_refresh
      (kind,eagle_ids,reason,source,log_card_change)
      SELECT 0, array_agg(i), 'manual', 'cursor-resume', true FROM generate_series(1000,1110) i
      RETURNING id::text`);
    const id = inserted.rows[0].id;
    const original = await db('board.queued_row_refresh').where('id', id).first();
    await db.raw('SELECT * FROM board.run_queued_refreshes(1)');
    const partial = await db('board.queued_row_refresh').where('id', id).first();
    expect(partial.processed_count).toBe(50);
    expect(partial.done_at).toBe(null);
    expect(partial.eagle_ids).toEqual(original.eagle_ids);
    expect(partial.scope_keys).toEqual(original.scope_keys);
    // An old worker cannot discard new progress by replacing the list with its own remainder.
    await expect(
      db.raw('UPDATE board.queued_row_refresh SET eagle_ids=eagle_ids[51:] WHERE id=?', [id]),
    ).rejects.toMatchObject({ code: '55000' });
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 1,
      statementTimeoutMs: 10000,
    });
    await worker.runOnce();
    const done = await db('board.queued_row_refresh').where('id', id).first();
    expect(done.processed_count).toBe(111);
    expect(done.done_at).not.toBe(null);
    expect(done.eagle_ids).toEqual(original.eagle_ids);
    const journal = await db.raw<{ rows: { n: number; distinct_ids: number }[] }>(
      `SELECT count(*)::int AS n, count(DISTINCT eagle_id)::int AS distinct_ids FROM board.change_log
       WHERE eagle_id BETWEEN 1000 AND 1110 AND impact=2`,
    );
    expect(journal.rows[0]).toEqual({ n: 111, distinct_ids: 111 });
  });

  it('keeps the SQL fallback out while another worker owns the transaction lease', async () => {
    const holder = await db.transaction();
    try {
      await holder.raw('SELECT pg_advisory_xact_lock(?)', [BOARD_ROW_UPDATE_LOCK_KEY]);
      const result = await db.raw<{ rows: unknown[] }>('SELECT * FROM board.run_queued_refreshes(1)');
      expect(result.rows).toEqual([]);
    } finally {
      await holder.rollback();
    }
  });
});
