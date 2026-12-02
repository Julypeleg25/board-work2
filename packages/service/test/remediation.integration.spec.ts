import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';
import { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';

const db = createTestKnex();
const worker = new BoardDataUpdater(db, {
  enabled: true,
  intervalMs: 1000,
  batch: 20,
  statementTimeoutMs: 10_000,
});
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());
const seq = async () =>
  (await db.raw('SELECT coalesce(max(seq),0)::text AS seq FROM board.change_log')).rows[0].seq as string;

describe('durable source signals and bounded inline projection', () => {
  it('publishes VIEW obligations after a pelt-only queued repair even with unchanged timestamps', async () => {
    const before = await seq();
    await db.transaction(async (trx) => {
      await trx.raw("SET LOCAL board.inline_limit='1'");
      await trx.raw(`UPDATE herd.eagle SET pelt='{"repair":"document"}' WHERE id IN (?,?)`, [ID.e1, ID.e3]);
    });
    await worker.runOnce();
    const result = await db.raw('SELECT eagle_id::text, impact FROM board.change_log WHERE seq>?::bigint', [
      before,
    ]);
    expect(result.rows).toEqual(
      expect.arrayContaining([
        { eagle_id: ID.e1, impact: 2 },
        { eagle_id: ID.e3, impact: 2 },
      ]),
    );
    expect(result.rows.every((row: { impact: number }) => row.impact === 2)).toBe(true);
  });

  it('captures moose document updates even when an unrelated timestamp masks its version', async () => {
    await db.raw(`UPDATE herd.eagle SET "updatedAt"=now()+interval '1 day' WHERE id=?`, [ID.e1]);
    const before = await seq();
    await db.raw(`UPDATE herd.moose SET pelt='{"parent":"new"}', "updatedAt"=now() WHERE id=?`, [ID.m1]);
    const rows = await db.raw(
      'SELECT impact FROM board.change_log WHERE seq>?::bigint AND eagle_id=?::bigint',
      [before, ID.e1],
    );
    expect(rows.rows).toContainEqual({ impact: 2 });
  });

  it('signals option dependencies without any projected eagle and suppresses irrelevant updates', async () => {
    await db.raw(`INSERT INTO herd.wolf(id,name) VALUES('999999','empty')`);
    const before = await seq();
    await db.raw(`UPDATE herd.wolf SET name='renamed' WHERE id='999999'`);
    const rows = await db.raw('SELECT kind,keys,impact FROM board.change_log WHERE seq>?::bigint', [before]);
    expect(rows.rows).toEqual([{ kind: 3, keys: ['wolf:999999'], impact: 4 }]);
    const after = await seq();
    await db.raw(`UPDATE herd.wolf SET "updatedAt"=now() WHERE id='999999'`);
    expect(await seq()).toBe(after);
  });

  it('invalidates all preset consumers on truncate', async () => {
    const before = await seq();
    await db.raw('TRUNCATE herd.preset');
    const rows = await db.raw('SELECT keys FROM board.change_log WHERE seq>?::bigint', [before]);
    expect(rows.rows).toContainEqual({ keys: ['preset:*'] });
  });

  it('invalidates option consumers on source-table truncate', async () => {
    const before = await seq();
    await db.raw('TRUNCATE herd.hawk');
    const rows = await db.raw('SELECT keys,impact FROM board.change_log WHERE seq>?::bigint', [before]);
    expect(rows.rows).toContainEqual({ keys: ['options:*'], impact: 4 });
    await worker.runOnce();
  });

  it('queues instead of waiting behind a projection bucket held by another transaction', async () => {
    const holder = await db.transaction();
    try {
      await holder.raw('SELECT pg_advisory_xact_lock(board.entity_lock_key(0::smallint, ?::bigint))', [ID.e1]);
      await db.transaction(async (trx) => {
        await trx.raw("SET LOCAL statement_timeout='300ms'");
        await trx.raw(`UPDATE herd.eagle SET remark='no-lock-wait' WHERE id=?`, [ID.e1]);
      });
      const queued = await db.raw(
        `SELECT count(*)::int AS n FROM board.queued_row_refresh WHERE done_at IS NULL AND reason='error'`,
      );
      expect(queued.rows[0].n).toBeGreaterThan(0);
    } finally {
      await holder.rollback();
    }
    await worker.runOnce();
    const flat = await db.raw('SELECT remark FROM board.eagle_row WHERE kind=0 AND eagle_id=?', [ID.e1]);
    expect(flat.rows[0].remark).toBe('no-lock-wait');
  });

  it('waits for a bucket released within board.lock_wait_ms and projects inline, queuing nothing', async () => {
    await worker.runOnce(); // an empty queue to compare against
    const before = await db.raw(`SELECT coalesce(max(id), 0)::text AS id FROM board.queued_row_refresh`);
    const holder = await db.transaction();
    await holder.raw('SELECT pg_advisory_xact_lock(board.entity_lock_key(0::smallint, ?::bigint))', [ID.e1]);
    const release = new Promise<void>((resolve) =>
      setTimeout(() => void holder.rollback().then(() => resolve()), 30),
    );
    await db.transaction(async (trx) => {
      await trx.raw("SET LOCAL board.lock_wait_ms = '2000'");
      await trx.raw(`UPDATE herd.eagle SET remark='waited-for-bucket' WHERE id=?`, [ID.e1]);
      expect((await trx.raw(`SHOW lock_timeout`)).rows[0].lock_timeout).toBe('0'); // restored after the wait
    });
    await release;
    const queued = await db.raw(`SELECT count(*)::int AS n FROM board.queued_row_refresh WHERE id > ?::bigint`, [
      before.rows[0].id,
    ]);
    expect(queued.rows[0].n).toBe(0);
    const flat = await db.raw('SELECT remark FROM board.eagle_row WHERE kind=0 AND eagle_id=?', [ID.e1]);
    expect(flat.rows[0].remark).toBe('waited-for-bucket');
  });

  it('queues at once behind a held bucket when board.lock_wait_ms is 0', async () => {
    const holder = await db.transaction();
    try {
      await holder.raw('SELECT pg_advisory_xact_lock(board.entity_lock_key(0::smallint, ?::bigint))', [ID.e1]);
      const started = Date.now();
      await db.transaction(async (trx) => {
        await trx.raw("SET LOCAL board.lock_wait_ms = '0'");
        await trx.raw(`UPDATE herd.eagle SET remark='no-wait' WHERE id=?`, [ID.e1]);
      });
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      await holder.rollback();
    }
    await worker.runOnce();
    const flat = await db.raw('SELECT remark FROM board.eagle_row WHERE kind=0 AND eagle_id=?', [ID.e1]);
    expect(flat.rows[0].remark).toBe('no-wait');
  });

  it('durably defers projection for an invalid writer inline setting', async () => {
    await db.transaction(async (trx) => {
      await trx.raw("SET LOCAL board.inline_limit='invalid'");
      await trx.raw(`UPDATE herd.eagle SET remark='invalid-setting-recovered' WHERE id=?`, [ID.e1]);
    });
    await worker.runOnce();
    const rows = await db.raw('SELECT remark FROM board.eagle_row WHERE kind=0 AND eagle_id=?', [ID.e1]);
    expect(rows.rows[0].remark).toBe('invalid-setting-recovered');
  });

  it('rolls back source changes when ID capture fails', async () => {
    await expect(db.raw(`UPDATE herd.eagle SET id='invalid-id' WHERE id=?`, [ID.e1])).rejects.toMatchObject({
      code: '22P02',
    });
    expect((await db.raw('SELECT id FROM herd.eagle WHERE id=?', [ID.e1])).rows).toHaveLength(1);
  });

  it('rolls back source changes when relationship resolution fails', async () => {
    const definition = await db.raw<{ rows: { sql: string }[] }>(
      `SELECT pg_get_functiondef('board.eagle_ids_by_column(text,text[])'::regprocedure) AS sql`,
    );
    try {
      await db.raw(`CREATE OR REPLACE FUNCTION board.eagle_ids_by_column(p_column text,p_values text[],OUT eagle_ids text[],OUT bank_eagle_ids text[])
        LANGUAGE plpgsql STABLE AS $$ BEGIN RAISE EXCEPTION 'injected resolver failure'; END $$`);
      await expect(
        db.raw(`UPDATE herd.fox SET name='must-rollback' WHERE id=?`, [ID.f1]),
      ).rejects.toMatchObject({ code: 'P0001' });
      expect((await db.raw('SELECT name FROM herd.fox WHERE id=?', [ID.f1])).rows[0].name).not.toBe(
        'must-rollback',
      );
    } finally {
      await db.raw(definition.rows[0].sql);
    }
  });

  it('rolls back rather than losing a recovery obligation when queue insertion fails', async () => {
    await db.raw(`CREATE FUNCTION board.reject_test_queue() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected queue permission failure' USING ERRCODE='42501'; END $$`);
    await db.raw(
      `CREATE TRIGGER reject_test_queue BEFORE INSERT ON board.queued_row_refresh FOR EACH ROW EXECUTE FUNCTION board.reject_test_queue()`,
    );
    try {
      await expect(
        db.transaction(async (trx) => {
          await trx.raw('SET LOCAL board.inline_limit=0');
          await trx.raw(`UPDATE herd.eagle SET remark='must-rollback' WHERE id=?`, [ID.e1]);
        }),
      ).rejects.toMatchObject({ code: '42501' });
      expect((await db.raw('SELECT remark FROM herd.eagle WHERE id=?', [ID.e1])).rows[0].remark).not.toBe(
        'must-rollback',
      );
    } finally {
      await db.raw('DROP TRIGGER reject_test_queue ON board.queued_row_refresh');
      await db.raw('DROP FUNCTION board.reject_test_queue()');
    }
  });

  it('honors source statement cancellation while the recovery queue is locked', async () => {
    const holder = await db.transaction();
    try {
      await holder.raw('LOCK TABLE board.queued_row_refresh IN ACCESS EXCLUSIVE MODE');
      await expect(
        db.transaction(async (trx) => {
          await trx.raw('SET LOCAL board.inline_limit=0');
          await trx.raw("SET LOCAL statement_timeout='100ms'");
          await trx.raw(`UPDATE herd.eagle SET remark='cancelled-source' WHERE id=?`, [ID.e1]);
        }),
      ).rejects.toMatchObject({ code: '57014' });
    } finally {
      await holder.rollback();
    }
    expect((await db.raw('SELECT remark FROM herd.eagle WHERE id=?', [ID.e1])).rows[0].remark).not.toBe(
      'cancelled-source',
    );
  });
});
