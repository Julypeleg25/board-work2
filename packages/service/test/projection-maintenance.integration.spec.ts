import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import {
  BoardDataUpdater,
  isBoardDataUpdaterHealthy,
} from '../src/database/refresh-queue/board-data-updater';
import {
  type PendingBoardUpdates,
  pendingBoardUpdatesAffectSelection,
} from '../src/stored-board-data/pending-board-updates';

const db = createTestKnex(4);
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('projection maintenance review', () => {
  it('ignores timestamp-only writes through triggers, direct repair and committed rebuild for both kinds', async () => {
    await db.raw(`INSERT INTO herd."bankEagle" SELECT * FROM herd.eagle WHERE id='101'`);
    const snapshot = async () =>
      (
        await db.raw<{ rows: { value }[] }>(`
      SELECT jsonb_agg(to_jsonb(r) || jsonb_build_object('_tuple',r.ctid::text) ORDER BY kind,eagle_id) AS value
      FROM board.eagle_row r`)
      ).rows[0].value;
    const before = await snapshot();
    const journal = (
      await db.raw<{ rows: { n: string }[] }>('SELECT count(*)::text AS n FROM board.change_log')
    ).rows[0].n;
    const queue = (
      await db.raw<{ rows: { n: string }[] }>('SELECT count(*)::text AS n FROM board.queued_row_refresh')
    ).rows[0].n;
    await db.transaction(async (trx) => {
      // Any accidental projection obligation must become visible in the queue, even if a row compared equal.
      await trx.raw(`SET LOCAL board.inline_limit='0'`);
      for (const table of ['eagle', '"bankEagle"', 'moose', 'otter', 'fox', 'badger']) {
        await trx.raw(`UPDATE herd.${table} SET "updatedAt"="updatedAt"+interval '1 day'`);
      }
    });
    for (const kind of [0, 1]) {
      const repaired = await db.raw<{ rows: { n: number }[] }>(
        'SELECT board.refresh_eagle_rows(?::smallint,ARRAY[101,102,103,104,105]::text[]) AS n',
        [kind],
      );
      expect(repaired.rows[0].n).toBe(0);
      await db.raw('CALL board.rebuild(?::smallint,2)', [kind]);
    }
    expect(await snapshot()).toEqual(before);
    expect(
      (await db.raw<{ rows: { n: string }[] }>('SELECT count(*)::text AS n FROM board.change_log')).rows[0].n,
    ).toBe(journal);
    expect(
      (await db.raw<{ rows: { n: string }[] }>('SELECT count(*)::text AS n FROM board.queued_row_refresh'))
        .rows[0].n,
    ).toBe(queue);
    await db.raw(`DELETE FROM herd."bankEagle" WHERE id='101'`);
  });

  it('keeps bank-only repairs operationally visible without making boards stale', async () => {
    await db.raw(`INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source)
      VALUES(1,NULL,'manual','bank-only')`);
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await feed.poll();
    expect(feed.healthReport().state).toBe('HEALTHY');
    const worker = new BoardDataUpdater(db, {
      repairEnabled: false,
      intervalMs: 1000,
      maxJobsPerRound: 1,
      statementTimeoutMs: 1000,
    });
    const health = await db.raw<{ rows: { repairs_pending: string }[] }>(
      `SELECT repairs_pending FROM board.health`,
    );
    expect(Number(health.rows[0].repairs_pending)).toBeGreaterThan(0);
    expect(worker.health().enabled).toBe(false);
    await db.raw(`DELETE FROM board.queued_row_refresh WHERE source='bank-only'`);
  });

  it('retains known old/current coverage for a job larger than 32 IDs', async () => {
    const ids = Array.from({ length: 80 }, (_, i) => String(101 + i));
    const result = await db.raw<{ rows: { scope_complete: boolean; scope_keys: string[] }[] }>(
      `INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source)
      VALUES(0,?::text[],'manual','large-scope') RETURNING scope_complete,scope_keys`,
      [ids],
    );
    expect(result.rows[0].scope_complete).toBe(true);
    expect(result.rows[0].scope_keys).toContain(`fox:${ID.f1}`);
    expect(result.rows[0].scope_keys).toContain('eagle:180');
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    let scope: PendingBoardUpdates = { pending: false, unknown: false, keys: [] };
    feed.onPendingBoardUpdatesChange((value) => {
      scope = value;
    });
    await feed.poll();
    expect(feed.healthReport().state).toBe('PROJECTION_PENDING_SCOPED');
    expect(pendingBoardUpdatesAffectSelection(scope, [`fox:${ID.f1}`])).toBe(true);
    expect(pendingBoardUpdatesAffectSelection(scope, ['fox:999999'])).toBe(false);
    await db.raw(`DELETE FROM board.queued_row_refresh WHERE source='large-scope'`);
  });

  it('canonicalizes all relationship ID sets and repeated projection writes nothing', async () => {
    await db.raw('SELECT board.refresh_eagle_rows(0::smallint, ?::text[])', [
      [ID.e1, ID.e2, ID.e3, ID.e4, ID.e5],
    ]);
    for (let i = 0; i < 3; i++) {
      const result = await db.raw<{ rows: { n: number }[] }>(
        'SELECT board.refresh_eagle_rows(0::smallint, ?::text[]) AS n',
        [[ID.e1, ID.e2, ID.e3, ID.e4, ID.e5]],
      );
      expect(result.rows[0].n).toBe(0);
    }
    const rows = await db.raw<{
      rows: { wolf_ids: string[]; hawk_ids: string[]; elephant_ids: string[]; hornet_ids: string[] }[];
    }>(
      `SELECT wolf_ids::text[],hawk_ids::text[],elephant_ids::text[],hornet_ids::text[] FROM board.eagle_row`,
    );
    for (const row of rows.rows)
      for (const ids of Object.values(row)) {
        expect(ids).toEqual([...new Set(ids)].sort((a, b) => Number(a) - Number(b)));
      }
  });

  it('projects both the departed and arriving prey when a wolf ID changes', async () => {
    await db.raw(`UPDATE herd.wolf SET id='799', "preyIds"=ARRAY[?]::varchar[] WHERE id=?`, [ID.fc3, ID.w1]);
    const rows = await db.raw<{ rows: { eagle_id: string; wolf_ids: string[] }[] }>(
      `SELECT eagle_id::text,wolf_ids::text[] FROM board.eagle_row WHERE kind=0 ORDER BY eagle_id`,
    );
    expect(rows.rows.find((r) => r.eagle_id === ID.e1)?.wolf_ids).not.toContain(ID.w1);
    expect(rows.rows.find((r) => r.eagle_id === ID.e2)?.wolf_ids).not.toContain(ID.w1);
    expect(rows.rows.find((r) => r.eagle_id === ID.e3)?.wolf_ids).toContain('799');
    await db.raw(`UPDATE herd.wolf SET id=?, "preyIds"=?::varchar[] WHERE id='799'`, [
      ID.w1,
      [ID.fc1, ID.fc2, ID.fcDangling],
    ]);
  });

  it('does not contend on IDs that formerly shared a bucket, or on the other kind', async () => {
    const holder = await db.transaction();
    try {
      await holder.raw('SELECT pg_advisory_xact_lock(board.entity_lock_key(0::smallint, ?::bigint))', [
        ID.e1,
      ]);
      const locks = await db.transaction(async (trx) =>
        trx.raw<{ rows: { unrelated: boolean; other_kind: boolean; same: boolean }[] }>(`SELECT
        pg_try_advisory_xact_lock(board.entity_lock_key(0::smallint, 4197)) AS unrelated,
        pg_try_advisory_xact_lock(board.entity_lock_key(1::smallint, 101)) AS other_kind,
        pg_try_advisory_xact_lock(board.entity_lock_key(0::smallint, 101)) AS same`),
      );
      expect(locks.rows[0]).toEqual({ unrelated: true, other_kind: true, same: false });
    } finally {
      await holder.rollback();
    }
  });

  it('delays transient retries, quarantines invalid data, and explicitly recovers terminal work', async () => {
    const queued = await db.raw<{
      rows: { id: string }[];
    }>(`INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source)
      VALUES(0,ARRAY[101]::text[],'manual','retry-test') RETURNING id::text`);
    const id = queued.rows[0].id;
    await db.raw(`SELECT board.record_refresh_failure(?::bigint,'55P03','lock busy')`, [id]);
    const row = (
      await db.raw<{ rows: { attempts: number; failure_class: string; delayed: boolean }[] }>(
        `SELECT attempts,failure_class,retry_at>now() AS delayed FROM board.queued_row_refresh WHERE id=?`,
        [id],
      )
    ).rows[0];
    expect(row).toEqual({ attempts: 1, failure_class: 'transient', delayed: true });
    await db.raw(`SELECT board.record_refresh_failure(?::bigint,'22P02','invalid source')`, [id]);
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 1,
      statementTimeoutMs: 1000,
    });
    await worker.runOnce();
    expect(worker.health().givenUp).toBe(1);
    expect(isBoardDataUpdaterHealthy(worker.health(), Date.now(), 1000)).toBe(false);
    await db.raw(`SELECT board.retry_queued_refresh(?::bigint)`, [id]);
    await worker.runOnce();
    const recovered = await db.raw<{ rows: { done: boolean; recovery_count: number }[] }>(
      `SELECT done_at IS NOT NULL AS done,recovery_count FROM board.queued_row_refresh WHERE id=?`,
      [id],
    );
    expect(recovered.rows[0]).toEqual({ done: true, recovery_count: 1 });
  });

  it('cleans orphan rows in committed chunks and can restart after interruption', async () => {
    // Bypass source triggers only in this disposable fixture to simulate reconciliation drift.
    await db.transaction(async (trx) => {
      await trx.raw(`ALTER TABLE herd.eagle DISABLE TRIGGER USER`);
      await trx.raw(`DELETE FROM herd.eagle WHERE id=ANY(?::text[])`, [[ID.e1, ID.e2, ID.e3]]);
      await trx.raw(`ALTER TABLE herd.eagle ENABLE TRIGGER USER`);
      await trx.raw(`DO $$ DECLARE t record; BEGIN
        FOR t IN SELECT tgname FROM pg_trigger WHERE tgrelid='herd.eagle'::regclass AND tgname LIKE 'board_%'
        LOOP EXECUTE format('ALTER TABLE herd.eagle ENABLE ALWAYS TRIGGER %I', t.tgname); END LOOP;
      END $$`);
    });
    await db.raw(`CREATE FUNCTION board.interrupt_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF OLD.eagle_id=103 THEN RAISE EXCEPTION 'cleanup interrupted'; END IF; RETURN OLD; END $$`);
    await db.raw(
      `CREATE TRIGGER interrupt_cleanup BEFORE DELETE ON board.eagle_row FOR EACH ROW EXECUTE FUNCTION board.interrupt_cleanup()`,
    );
    try {
      await expect(db.raw('CALL board.rebuild(0::smallint,1)')).rejects.toThrow('cleanup interrupted');
    } finally {
      await db.raw('DROP TRIGGER interrupt_cleanup ON board.eagle_row');
    }
    const rows = await db.raw<{ rows: { eagle_id: string }[] }>(
      `SELECT eagle_id::text FROM board.eagle_row WHERE kind=0 AND eagle_id<=103 ORDER BY eagle_id`,
    );
    expect(rows.rows).toEqual([{ eagle_id: ID.e3 }]);
    await db.raw('CALL board.rebuild(0::smallint,1)');
    const drift = await db.raw<{ rows: { missing: string; extra: string }[] }>(
      'SELECT * FROM board.missing_and_leftover_rows(0::smallint)',
    );
    expect(drift.rows[0]).toEqual({ missing: '0', extra: '0' });
  });
});
