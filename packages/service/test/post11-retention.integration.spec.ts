import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { JOURNAL_CLEANUP_BATCH_ROWS, BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex(3);
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('journal retention correctness and bounded work', () => {
  it('bounds deletion batches and advances the prune generation only when rows were removed', async () => {
    const total = JOURNAL_CLEANUP_BATCH_ROWS + 5;
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys,at)
      SELECT 0,1,'U',ARRAY['test:retention-batch'],now()-interval '2 days' FROM generate_series(1,?)`,
      [total],
    );
    const prune = async () =>
      (await db.raw<{ rows: { deleted: string }[] }>('SELECT board.delete_old_change_log_rows() AS deleted')).rows[0]
        .deleted;
    expect(Number(await prune())).toBe(JOURNAL_CLEANUP_BATCH_ROWS);
    expect(Number(await prune())).toBe(5);
    const before = await db('board.change_log_deletion_progress').first();
    expect(Number(await prune())).toBe(0);
    expect(await db('board.change_log_deletion_progress').first()).toEqual(before);
  });

  it('continues full journal and completed-repair batches on subsequent rounds instead of waiting an hour', async () => {
    const total = JOURNAL_CLEANUP_BATCH_ROWS + 3;
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys,at)
      SELECT 0,1,'U',ARRAY['test:worker-prune'],now()-interval '2 days' FROM generate_series(1,?)`,
      [total],
    );
    await db.raw(
      `INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source,done_at)
      SELECT NULL,ARRAY[1::bigint],'manual','completed-prune',now()-interval '8 days' FROM generate_series(1,?)`,
      [total],
    );
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 1,
      statementTimeoutMs: 10000,
    });
    await worker.runOnce();
    expect(
      Number(
        (await db('board.change_log').whereRaw("keys[1]='test:worker-prune'").count('* AS n').first())?.n,
      ),
    ).toBe(3);
    expect(
      Number((await db('board.queued_row_refresh').where('source', 'completed-prune').count('* AS n').first())?.n),
    ).toBe(3);
    await worker.runOnce();
    expect(
      Number(
        (await db('board.change_log').whereRaw("keys[1]='test:worker-prune'").count('* AS n').first())?.n,
      ),
    ).toBe(0);
    expect(
      Number((await db('board.queued_row_refresh').where('source', 'completed-prune').count('* AS n').first())?.n),
    ).toBe(0);
  });

  it('rolls back a maintenance batch on lock timeout and retries after contention clears', async () => {
    await db.raw(
      "INSERT INTO board.change_log(kind,eagle_id,op,keys,at) VALUES(0,1,'U',ARRAY['test:prune-lock'],now()-interval '2 days')",
    );
    const lock = await db.transaction();
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 1,
      statementTimeoutMs: 10000,
    });
    try {
      await lock.raw('SELECT * FROM board.change_log_deletion_progress FOR UPDATE');
      await worker.runOnce();
      expect(worker.health().lastErrorCode).toBe('55P03');
      expect(
        Number(
          (await db('board.change_log').whereRaw("keys[1]='test:prune-lock'").count('* AS n').first())?.n,
        ),
      ).toBe(1);
    } finally {
      await lock.rollback();
    }
    await worker.runOnce();
    expect(
      Number((await db('board.change_log').whereRaw("keys[1]='test:prune-lock'").count('* AS n').first())?.n),
    ).toBe(0);
  });

  it('reconciles a pruned late commit even when the highest deleted sequence does not advance', async () => {
    const late = await db.transaction();
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    let gaps = 0;
    feed.onTransition(({ reason }) => {
      if (reason === 'RETENTION_GAP') {
        gaps += 1;
      }
    });
    try {
      await late.raw(
        "INSERT INTO board.change_log(kind,eagle_id,op,keys,at) VALUES(0,1,'U',ARRAY['test:retention-late'],now()-interval '2 days')",
      );
      await db.raw(
        "INSERT INTO board.change_log(kind,eagle_id,op,keys,at) VALUES(0,2,'U',ARRAY['test:retention-late'],now()-interval '2 days')",
      );
      await db.raw(
        "INSERT INTO board.change_log(kind,eagle_id,op,keys) VALUES(0,3,'U',ARRAY['test:retention-late'])",
      );
      await feed.poll();
      await db.raw('SELECT board.delete_old_change_log_rows()');
      await feed.poll();
      expect(gaps).toBe(1);
      await feed.poll();
      const before = await db('board.change_log_deletion_progress').first('highest_deleted_sequence');
      await late.commit();
      await db.raw('SELECT board.delete_old_change_log_rows()');
      expect(await db('board.change_log_deletion_progress').first('highest_deleted_sequence')).toEqual(before);
      await feed.poll();
      expect(gaps).toBe(2);
      await feed.poll();
      expect(feed.isJournalTrackingAvailable()).toBe(true);
    } finally {
      if (!late.isCompleted()) await late.rollback();
      await db.raw("DELETE FROM board.change_log WHERE keys[1]='test:retention-late'");
    }
  });
});
