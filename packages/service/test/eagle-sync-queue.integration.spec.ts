import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

/**
 * The coalescing sync queue: one pending row per eagle, a revision that a worker must still find before it removes
 * the row, and workers that coordinate through the eagle advisory lock. Races are staged with open transactions and
 * by observing PostgreSQL's own lock waits, never with fixed sleeps.
 */
const LAB = join(__dirname, '../../..');

let db: Knex;

interface QueueRow {
  eagle_id: string;
  revision: string;
  queued_at: Date;
  requested_at: Date;
  failed_attempts: number;
  last_failed_at: Date | null;
}

async function queueRow(eagleId: string, connection: Knex = db): Promise<QueueRow | undefined> {
  const { rows } = await connection.raw<{ rows: QueueRow[] }>(
    'SELECT * FROM board.eagle_sync_queue WHERE eagle_id = ?',
    [eagleId],
  );

  return rows[0];
}

async function queuedIds(): Promise<string[]> {
  const { rows } = await db.raw<{ rows: { eagle_id: string }[] }>(
    'SELECT eagle_id FROM board.eagle_sync_queue ORDER BY eagle_id',
  );

  return rows.map((row) => row.eagle_id);
}

async function remarkOf(eagleId: string): Promise<string | null | undefined> {
  const { rows } = await db.raw<{ rows: { remark: string | null }[] }>(
    'SELECT remark FROM board.eagle_row WHERE eagle_id = ?',
    [eagleId],
  );

  return rows[0]?.remark;
}

async function setRemark(eagleId: string, remark: string, connection: Knex = db): Promise<void> {
  await connection.raw('UPDATE herd.eagle SET remark = ? WHERE id = ?', [remark, eagleId]);
}

/** One worker pass in its own transaction; returns how many eagles it refreshed. */
async function workerPass(connection: Knex = db): Promise<number> {
  const { rows } = await connection.raw<{ rows: { synced: number }[] }>(
    'SELECT board.sync_queued_eagles(500) AS synced',
  );

  return rows[0].synced;
}

async function changeLogCount(where = 'true'): Promise<number> {
  const { rows } = await db.raw<{ rows: { count: number }[] }>(
    `SELECT count(*)::int AS count FROM board.change_log WHERE ${where}`,
  );

  return rows[0].count;
}

async function backendPid(connection: Knex): Promise<number> {
  return (await connection.raw<{ rows: { pid: number }[] }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
}

/** Resolves once PostgreSQL reports the backend waiting for a lock. */
async function waitUntilBlocked(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const { rows } = await db.raw<{ rows: { waiting: boolean }[] }>(
      `SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = ?`,
      [pid],
    );
    if (rows[0]?.waiting) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`Backend ${pid} never waited for a lock`);
}

/** Claims the eagle the way a worker does and returns the revision read under the lock. */
async function claim(worker: Knex.Transaction, eagleId: string): Promise<string> {
  const { rows } = await worker.raw<{ rows: { claimed: boolean }[] }>(
    'SELECT pg_try_advisory_xact_lock(board.eagle_lock_key(?)) AS claimed',
    [eagleId],
  );
  expect(rows[0].claimed).toBe(true);

  return (await queueRow(eagleId, worker))!.revision;
}

beforeAll(async () => {
  db = createTestKnex(6);
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await db.raw(`UPDATE herd.eagle SET "hornetIds" = '["${ID.h1}"]'::jsonb WHERE id = ?`, [ID.e4]);
  await db.raw('SELECT board.sync_queued_eagles(500)');
  await db.raw('TRUNCATE board.change_log, board.eagle_sync_queue');
});

describe('enqueueing', () => {
  it('1. combines several updates before processing into one pending eagle and one refresh', async () => {
    await setRemark(ID.e1, 'one');
    const first = (await queueRow(ID.e1))!;
    await setRemark(ID.e1, 'two');
    await setRemark(ID.e1, 'three');
    const last = (await queueRow(ID.e1))!;

    expect(await queuedIds()).toEqual([ID.e1]);
    expect(BigInt(last.revision)).toBeGreaterThan(BigInt(first.revision));
    // the waiting time of outstanding work is not restarted by later requests
    expect(last.queued_at).toEqual(first.queued_at);
    expect(last.requested_at.getTime()).toBeGreaterThanOrEqual(first.requested_at.getTime());
    expect(await remarkOf(ID.e1)).not.toBe('three');

    expect(await workerPass()).toBe(1);

    expect(await remarkOf(ID.e1)).toBe('three');
    expect(await queuedIds()).toEqual([]);
    expect(await changeLogCount(`changed_fields = ARRAY['remark']`)).toBe(1);
    expect(await changeLogCount()).toBe(2); // the flat-row change and one queued-refresh notification
  });

  it('9. handles duplicate and null ids in one enqueue call', async () => {
    await db.raw('SELECT board.queue_eagles(ARRAY[?, ?, ?, NULL, ?]::text[])', [ID.e2, ID.e1, ID.e1, ID.e2]);

    expect(await queuedIds()).toEqual([ID.e1, ID.e2]);

    // and again while both are pending: the same statement updates each row once
    await db.raw('SELECT board.queue_eagles(ARRAY[?, ?, ?]::text[])', [ID.e1, ID.e2, ID.e1]);

    expect(await queuedIds()).toEqual([ID.e1, ID.e2]);
  });

  it('11. proceeds while another transaction holds the eagle advisory sync lock', async () => {
    const holder = await db.transaction();

    try {
      await holder.raw('SELECT pg_advisory_xact_lock(board.eagle_lock_key(?))', [ID.e1]);

      await db.transaction(async (writer) => {
        await writer.raw(`SET LOCAL lock_timeout = '1s'`);
        await setRemark(ID.e1, 'written under a held sync lock', writer);
      });

      expect(await queuedIds()).toEqual([ID.e1]);
    } finally {
      await holder.rollback();
    }
  });

  it('fails the source write when the queue write fails', async () => {
    await db.raw('ALTER TABLE board.eagle_sync_queue ADD CONSTRAINT reject_everything CHECK (false) NOT VALID');

    try {
      await expect(setRemark(ID.e1, 'must not be kept')).rejects.toThrow(/reject_everything/);
    } finally {
      await db.raw('ALTER TABLE board.eagle_sync_queue DROP CONSTRAINT reject_everything');
    }

    const { rows } = await db.raw<{ rows: { remark: string | null }[] }>(
      'SELECT remark FROM herd.eagle WHERE id = ?',
      [ID.e1],
    );
    expect(rows[0].remark).not.toBe('must not be kept');
  });
});

describe('processing against concurrent source changes', () => {
  it('2. keeps a request whose source change committed during processing', async () => {
    await setRemark(ID.e1, 'before the refresh');
    const worker = await db.transaction();

    try {
      const observed = await claim(worker, ID.e1);
      await worker.raw('SELECT board.sync_eagle_rows(ARRAY[?]::text[])', [ID.e1]);

      // commits after the worker computed the row and before it ends the refresh
      await setRemark(ID.e1, 'during the refresh');

      await worker.raw('SELECT board.complete_eagle_sync(ARRAY[?]::text[], ARRAY[?]::bigint[])', [
        ID.e1,
        observed,
      ]);
      await worker.commit();

      const pending = (await queueRow(ID.e1))!;
      expect(pending.revision).not.toBe(observed);
      expect(pending.queued_at).toEqual(pending.requested_at); // its wait starts at the newer request
      expect(await remarkOf(ID.e1)).toBe('before the refresh');
    } finally {
      if (!worker.isCompleted()) await worker.rollback();
    }

    expect(await workerPass()).toBe(1);
    expect(await remarkOf(ID.e1)).toBe('during the refresh');
    expect(await queuedIds()).toEqual([]);
  });

  it('3a. leaves a request a source write is changing, without waiting for that write', async () => {
    await setRemark(ID.e1, 'before the refresh');
    const worker = await db.transaction();
    const writer = await db.transaction();

    try {
      const observed = await claim(worker, ID.e1);
      await worker.raw('SELECT board.sync_eagle_rows(ARRAY[?]::text[])', [ID.e1]);

      await setRemark(ID.e1, 'uncommitted while the worker finishes', writer);

      await worker.raw(`SET LOCAL lock_timeout = '1s'`);
      await worker.raw('SELECT board.complete_eagle_sync(ARRAY[?]::text[], ARRAY[?]::bigint[])', [
        ID.e1,
        observed,
      ]);
      await worker.commit();
      await writer.commit();

      expect((await queueRow(ID.e1))!.revision).not.toBe(observed);
    } finally {
      if (!worker.isCompleted()) await worker.rollback();
      if (!writer.isCompleted()) await writer.rollback();
    }

    expect(await workerPass()).toBe(1);
    expect(await remarkOf(ID.e1)).toBe('uncommitted while the worker finishes');
  });

  it('3b. recreates the request of a source write that arrives between the deletion and the commit', async () => {
    await setRemark(ID.e1, 'before the refresh');
    const worker = await db.transaction();
    const writer = await db.transaction();

    try {
      const observed = (await queueRow(ID.e1))!.revision;
      expect(await workerPass(worker)).toBe(1); // refreshed and deleted, not yet committed

      const writerPid = await backendPid(writer);
      const write = setRemark(ID.e1, 'after the deletion', writer);
      await waitUntilBlocked(writerPid); // the brief wait on the worker's final queue mutation
      await worker.commit();
      await write;
      await writer.commit();

      const pending = (await queueRow(ID.e1))!;
      expect(BigInt(pending.revision)).toBeGreaterThan(BigInt(observed));
      expect(await remarkOf(ID.e1)).toBe('before the refresh');
    } finally {
      if (!worker.isCompleted()) await worker.rollback();
      if (!writer.isCompleted()) await writer.rollback();
    }

    expect(await workerPass()).toBe(1);
    expect(await remarkOf(ID.e1)).toBe('after the deletion');
    expect(await queuedIds()).toEqual([]);
  });

  it('4. never matches a stale revision after the row was deleted and recreated', async () => {
    await setRemark(ID.e1, 'first request');
    const stale = (await queueRow(ID.e1))!.revision;
    expect(await workerPass()).toBe(1);
    expect(await queuedIds()).toEqual([]);

    await setRemark(ID.e1, 'second request');
    const recreated = (await queueRow(ID.e1))!.revision;
    expect(BigInt(recreated)).toBeGreaterThan(BigInt(stale));

    await db.raw('SELECT board.complete_eagle_sync(ARRAY[?]::text[], ARRAY[?]::bigint[])', [ID.e1, stale]);

    expect((await queueRow(ID.e1))!.revision).toBe(recreated);
  });

  it('5. never lets two workers calculate the same eagle at once', async () => {
    await setRemark(ID.e1, 'claimed by the first worker');
    await setRemark(ID.e2, 'claimed by the first worker');
    const first = await db.transaction();

    try {
      expect(await workerPass(first)).toBe(2); // holds both eagles until it commits

      // the second worker still sees both requests, cannot claim either eagle, and does not wait for them
      await db.transaction(async (second) => {
        await second.raw(`SET LOCAL lock_timeout = '1s'`);
        const { rows } = await second.raw<{ rows: { claimed: boolean }[] }>(
          'SELECT pg_try_advisory_xact_lock(board.eagle_lock_key(?)) AS claimed',
          [ID.e1],
        );
        expect(rows[0].claimed).toBe(false);
        expect(await workerPass(second)).toBe(0);
      });
      expect(await queuedIds()).toEqual([ID.e1, ID.e2]);

      await first.commit();
    } finally {
      if (!first.isCompleted()) await first.rollback();
    }

    expect(await workerPass()).toBe(0);
    expect(await queuedIds()).toEqual([]);
    expect(await changeLogCount(`changed_fields = ARRAY['remark']`)).toBe(2); // each eagle was computed once
  });

  it('10. removes the flat row of a deleted source eagle', async () => {
    expect(await remarkOf(ID.e5)).not.toBeUndefined();

    await db.raw('DELETE FROM herd.eagle WHERE id = ?', [ID.e5]);

    expect(await queuedIds()).toEqual([ID.e5]);
    expect(await workerPass()).toBe(1);
    expect(await remarkOf(ID.e5)).toBeUndefined();
    expect(await queuedIds()).toEqual([]);
    expect(await changeLogCount(`eagle_id = '${ID.e5}' AND operation = 'D'`)).toBe(1);
  });
});

describe('crash recovery and retries', () => {
  it('6. keeps the request and rolls back the flat row when the worker fails before commit', async () => {
    await setRemark(ID.e1, 'not yet committed by the worker');
    const before = (await queueRow(ID.e1))!;
    const worker = await db.transaction();

    expect(await workerPass(worker)).toBe(1);
    await worker.rollback();

    expect(await queueRow(ID.e1)).toEqual(before);
    expect(await remarkOf(ID.e1)).not.toBe('not yet committed by the worker');
    expect(await changeLogCount()).toBe(0);
  });

  it('7. leaves nothing to redo for a restarted worker after a successful commit', async () => {
    await setRemark(ID.e1, 'committed by the worker');
    expect(await workerPass()).toBe(1);
    const logged = await changeLogCount();

    const restarted = createTestKnex(1);

    try {
      expect(await workerPass(restarted)).toBe(0);
    } finally {
      await restarted.destroy();
    }

    expect(await queuedIds()).toEqual([]);
    expect(await remarkOf(ID.e1)).toBe('committed by the worker');
    expect(await changeLogCount()).toBe(logged);
  });

  it('8. counts a failure against the attempted request only, and lets other eagles through', async () => {
    // JSON null is legal source data that the projection rejects: this eagle fails every refresh
    await db.raw(`UPDATE herd.eagle SET "hornetIds" = 'null'::jsonb, remark = 'failing' WHERE id = ?`, [ID.e4]);
    await setRemark(ID.e1, 'healthy');

    expect(await workerPass()).toBe(1);

    expect(await remarkOf(ID.e1)).toBe('healthy');
    expect(await queuedIds()).toEqual([ID.e4]);
    const failed = (await queueRow(ID.e4))!;
    expect(failed.failed_attempts).toBe(1);
    expect(failed.last_failed_at).not.toBeNull();

    // not retried before its delay has passed
    expect(await workerPass()).toBe(0);
    expect((await queueRow(ID.e4))!.failed_attempts).toBe(1);

    // retry metadata for the attempted revision does not touch a newer request
    await db.raw(`UPDATE herd.eagle SET remark = 'newer request' WHERE id = ?`, [ID.e4]);
    const newer = (await queueRow(ID.e4))!;
    expect(newer.revision).not.toBe(failed.revision);
    expect(newer.failed_attempts).toBe(0);
    expect(newer.last_failed_at).toBeNull();
    expect(newer.queued_at).toEqual(failed.queued_at);

    await db.raw('SELECT board.note_failed_eagle_sync(?, ?)', [ID.e4, failed.revision]);

    expect(await queueRow(ID.e4)).toEqual(newer);

    // the newer request is tried at once, fails again, and is still there
    expect(await workerPass()).toBe(0);
    expect((await queueRow(ID.e4))!.failed_attempts).toBe(1);

    // a later retry succeeds once the source is repaired and the delay has passed
    await db.raw(`UPDATE herd.eagle SET "hornetIds" = '["${ID.h1}"]'::jsonb WHERE id = ?`, [ID.e4]);
    await db.raw(
      `UPDATE board.eagle_sync_queue SET failed_attempts = 1, last_failed_at = now() - interval '1 minute'
        WHERE eagle_id = ?`,
      [ID.e4],
    );

    expect(await workerPass()).toBe(1);
    expect(await queuedIds()).toEqual([]);
    expect(await remarkOf(ID.e4)).toBe('newer request');
  });
});

describe('migration from the append-only queue', () => {
  it('keeps one row for every eagle with outstanding work, with its oldest waiting time', async () => {
    await db.raw('DROP TABLE board.eagle_sync_queue CASCADE');
    await db.raw(`CREATE TABLE board.eagle_sync_queue (
      id bigserial PRIMARY KEY, eagle_id text NOT NULL,
      queued_at timestamptz NOT NULL DEFAULT now(), failed_attempts int NOT NULL DEFAULT 0)`);
    await db.raw(
      `INSERT INTO board.eagle_sync_queue (eagle_id, queued_at, failed_attempts) VALUES
        (?, '2026-01-01T00:00:00Z', 0), (?, '2026-01-02T00:00:00Z', 3), (?, '2026-01-03T00:00:00Z', 0),
        (?, '2026-01-04T00:00:00Z', 1)`,
      [ID.e1, ID.e1, ID.e1, ID.e2],
    );
    // the enqueue function of the append-only queue, as installed before the migration
    await db.raw(`CREATE OR REPLACE FUNCTION board.queue_eagles(eagle_ids text[]) RETURNS void LANGUAGE sql AS
      'INSERT INTO board.eagle_sync_queue (eagle_id) SELECT queued_id FROM unnest(eagle_ids) queued_id'`);
    await setRemark(ID.e1, 'changed before the migration');
    await setRemark(ID.e3, 'changed before the migration');

    const connection = await db.client.acquireConnection();

    try {
      for (const file of ['10-board-tables.sql', '12-board-source-triggers.sql', '13-board-maintenance.sql'])
        await connection.query(readFileSync(join(LAB, 'db/board', file), 'utf8'));
    } finally {
      await db.client.releaseConnection(connection);
    }

    expect(await queuedIds()).toEqual([ID.e1, ID.e2, ID.e3]);
    const migrated = (await queueRow(ID.e1))!;
    expect(migrated.queued_at.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(migrated.failed_attempts).toBe(0);

    expect(await workerPass()).toBe(3);
    expect(await queuedIds()).toEqual([]);
    expect(await remarkOf(ID.e1)).toBe('changed before the migration');
    expect(await remarkOf(ID.e3)).toBe('changed before the migration');
  });
});
