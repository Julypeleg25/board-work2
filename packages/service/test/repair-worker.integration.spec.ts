import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isBoardDataUpdaterHealthy, BOARD_UPDATE_BATCH_SIZE, BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

/** The repair worker against PostgreSQL 14: oversize work queued by the triggers, full rebuilds, the lease. */
const db = createTestKnex(3);
const options = { enabled: true, intervalMs: 60_000, batch: 20, statementTimeoutMs: 60_000 };

beforeAll(async () => {
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

const foxName = async (eagleId: string) =>
  (await db.raw(`SELECT fox_name FROM board.eagle_row WHERE kind = 0 AND eagle_id = ?`, [eagleId])).rows[0]
    ?.fox_name;

describe('RepairWorker', () => {
  it('keeps row repairs and backlog reporting live during its own long rebuild, and cancels on stop', async () => {
    await db.raw('ALTER PROCEDURE board.rebuild(smallint, integer) RENAME TO rebuild_original');
    await db.raw(`CREATE PROCEDURE board.rebuild(p_kind smallint, p_chunk integer DEFAULT 500)
      LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(20); END $$`);
    const worker = new BoardDataUpdater(db, options);
    try {
      await db.raw(
        `INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source) VALUES(0,NULL,'manual','slow-rebuild')`,
      );
      await worker.runOnce(false);
      let sleeping = false;
      for (let attempt = 0; attempt < 30 && !sleeping; attempt += 1) {
        const activity = await db.raw(
          `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE query LIKE 'CALL board.rebuild%' AND wait_event='PgSleep') AS sleeping`,
        );
        sleeping = activity.rows[0].sleeping;
        if (!sleeping) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(sleeping).toBe(true);
      await db.transaction(async (trx) => {
        await trx.raw(`SET LOCAL board.inline_limit=0`);
        await trx.raw(`UPDATE herd.fox SET name='During Rebuild' WHERE id=?`, [ID.f1]);
      });
      await worker.runOnce(false);
      expect(await foxName(ID.e1)).toBe('During Rebuild');
      expect(worker.health()).toMatchObject({ pending: 1, repaired: 1, rebuilds: 0 });
      await worker.stop();
      expect(worker.health().lastErrorCode).toBe('57014');
    } finally {
      await worker.stop();
      await db.raw(`DELETE FROM board.queued_row_refresh WHERE source='slow-rebuild'`);
      await db.raw('DROP PROCEDURE board.rebuild(smallint, integer)');
      await db.raw('ALTER PROCEDURE board.rebuild_original(smallint, integer) RENAME TO rebuild');
    }
  });
  it('projects the work a trigger queued as oversize, and marks it done', async () => {
    await db.transaction(async (trx) => {
      await trx.raw(`SET LOCAL board.inline_limit = 1`); // a fox has 3 eagles: queued, not projected
      await trx.raw(`UPDATE herd.fox SET name = 'Queued Den' WHERE id = ?`, [ID.f1]);
    });
    expect(await foxName(ID.e1)).not.toBe('Queued Den');
    const queued = await db.raw(
      `SELECT count(*)::int AS n FROM board.queued_row_refresh WHERE done_at IS NULL AND reason = 'oversize'`,
    );
    expect(queued.rows[0].n).toBe(1);

    const worker = new BoardDataUpdater(db, options);
    expect(await worker.runOnce()).toBe(true);
    expect(await foxName(ID.e1)).toBe('Queued Den');
    expect(worker.health()).toMatchObject({ repaired: 1, failed: 0, pending: 0 });
  });

  it('runs a queued full rebuild as committed chunks', async () => {
    await db.raw(`UPDATE board.eagle_row SET fox_name = 'drifted' WHERE kind = 0 AND eagle_id = ?`, [ID.e2]);
    await db.raw(
      `INSERT INTO board.queued_row_refresh (kind, eagle_ids, reason, source) VALUES (0, NULL, 'manual', 'test')`,
    );
    const worker = new BoardDataUpdater(db, options);
    await worker.runOnce();
    expect(await foxName(ID.e2)).not.toBe('drifted');
    expect(worker.health()).toMatchObject({ rebuilds: 1, pending: 0 });
  });

  it('lets one worker of the deployment run at a time (lease)', async () => {
    await db.transaction(async (trx) => {
      await trx.raw(`SET LOCAL board.inline_limit = 1`);
      await trx.raw(`UPDATE herd.fox SET name = 'Lease Den' WHERE id = ?`, [ID.f1]);
    });
    const holder = await db.client.acquireConnection();
    try {
      await db.raw('SELECT pg_advisory_lock(?)', [0x6865726472]).connection(holder);
      const blocked = new BoardDataUpdater(db, options);
      expect(await blocked.runOnce()).toBe(false);
      expect(await foxName(ID.e1)).not.toBe('Lease Den');
    } finally {
      await db.raw('SELECT pg_advisory_unlock(?)', [0x6865726472]).connection(holder);
      await db.client.releaseConnection(holder);
    }
    expect(await new BoardDataUpdater(db, options).runOnce()).toBe(true);
    expect(await foxName(ID.e1)).toBe('Lease Den');
  });

  it('updates a large queued item list in committed batches', async () => {
    // ids that do not exist pad the row past two slices; the real eagle is in the last slice
    await db.raw(`UPDATE board.eagle_row SET fox_name = 'sliced' WHERE kind = 0 AND eagle_id = ?`, [ID.e2]);
    const queued = await db.raw<{ rows: { id: string }[] }>(
      `INSERT INTO board.queued_row_refresh (kind, eagle_ids, reason, source)
       SELECT 0, array_agg(g) || ?::bigint, 'manual', 'test' FROM generate_series(900000001, 900000000 + ?) g RETURNING id::text`,
      [ID.e2, 2 * BOARD_UPDATE_BATCH_SIZE + 10],
    );
    const worker = new BoardDataUpdater(db, options);
    await worker.runOnce();
    expect(await foxName(ID.e2)).not.toBe('sliced');
    const row = await db.raw(
      `SELECT done_at IS NOT NULL AS done, attempts, processed_count, cardinality(eagle_ids) AS total FROM board.queued_row_refresh WHERE id = ?::bigint`,
      [queued.rows[0].id],
    );
    // Every slice advances a small cursor; the original work array stays intact for recovery and scope.
    expect(row.rows[0]).toMatchObject({ done: true, attempts: 1, processed_count: 111, total: 111 });
  });

  it('counts a failed attempt, and reports a given-up row as unhealthy', async () => {
    const queued = await db.raw<{ rows: { id: string }[] }>(
      `INSERT INTO board.queued_row_refresh (kind, eagle_ids, reason, source) VALUES (0, ARRAY[?::bigint], 'manual', 'test') RETURNING id::text`,
      [ID.e3],
    );
    const id = queued.rows[0].id;
    const errors: unknown[] = [];
    const worker = new BoardDataUpdater(db, { ...options, statementTimeoutMs: 1000 }, (error) =>
      errors.push(error),
    );
    const holder = await db.client.acquireConnection();
    try {
      await db.raw('BEGIN').connection(holder);
      await db.raw('LOCK TABLE board.eagle_row IN EXCLUSIVE MODE').connection(holder);
      await worker.runOnce(); // the slice waits for the lock and hits its statement timeout
    } finally {
      await db.raw('ROLLBACK').connection(holder);
      await db.client.releaseConnection(holder);
    }
    const row = await db.raw(
      `SELECT attempts, last_error, done_at FROM board.queued_row_refresh WHERE id = ?::bigint`,
      [id],
    );
    expect(row.rows[0]).toMatchObject({ attempts: 1, done_at: null });
    expect(row.rows[0].last_error).toMatch(/statement timeout/);
    expect(worker.health()).toMatchObject({ failed: 1, pending: 1, givenUp: 0 });

    await db.raw(`UPDATE board.queued_row_refresh SET attempts = 5 WHERE id = ?::bigint`, [id]);
    await worker.runOnce();
    expect(worker.health().givenUp).toBe(1);
    expect(isBoardDataUpdaterHealthy(worker.health(), Date.now(), options.intervalMs)).toBe(false);
    await db.raw(`UPDATE board.queued_row_refresh SET done_at = now() WHERE id = ?::bigint`, [id]);
  });

  it('a rebuild uses its own lease, so it never blocks row repairs', async () => {
    const holder = await db.client.acquireConnection();
    try {
      await db.raw('SELECT pg_advisory_lock(?)', [0x6865726462]).connection(holder); // another pod rebuilding
      await db.raw(
        `INSERT INTO board.queued_row_refresh (kind, eagle_ids, reason, source) VALUES (0, NULL, 'manual', 'test')`,
      );
      await db.transaction(async (trx) => {
        await trx.raw(`SET LOCAL board.inline_limit = 1`);
        await trx.raw(`UPDATE herd.fox SET name = 'Beside Rebuild' WHERE id = ?`, [ID.f1]);
      });
      const worker = new BoardDataUpdater(db, options);
      expect(await worker.runOnce()).toBe(true);
      expect(await foxName(ID.e1)).toBe('Beside Rebuild');
      expect(worker.health()).toMatchObject({ rebuilds: 0, pending: 1 }); // the rebuild waits for the other pod
    } finally {
      await db.raw('SELECT pg_advisory_unlock(?)', [0x6865726462]).connection(holder);
      await db.client.releaseConnection(holder);
    }
    const worker = new BoardDataUpdater(db, options);
    await worker.runOnce();
    expect(worker.health()).toMatchObject({ rebuilds: 1, pending: 0 });
  });
});
