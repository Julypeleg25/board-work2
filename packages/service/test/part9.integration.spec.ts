import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import { createKnex } from '../src/database/db-connection-factory';
import { readDatabaseReplicationState } from '../src/consistency/database-replication-state';
import { StartupDatabaseSourceGuard, requireAcceptedDatabaseSource } from '../src/consistency/database-source-guard';
import { ConsistentDatabaseReader } from '../src/consistency/consistent-database-reader';
import { ReadAbortedError, ReadAdmissionTimeoutError } from '../src/consistency/consistent-database-reader.errors';
import { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());
describe('Part 9 PostgreSQL failure boundaries', () => {
  it('aborts every read with the reader pool fully occupied and reuses only healthy connections', async () => {
    const pool = createKnex({
      url: process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
      poolMax: 2,
      acquireTimeoutMs: 1000,
      statementTimeoutMs: 1000,
      queryTimeoutMs: 2000,
      applicationName: 'herd-part9-cancel',
    });
    const guard = new StartupDatabaseSourceGuard(() => readDatabaseReplicationState(pool), 60000);
    await guard.start();
    const lane = new DatabaseReadAdmission(2);
    const reader = new ConsistentDatabaseReader(
      pool,
      pool,
      guard,
      lane,
      { maxWaitMs: 100, fallback: 'stale', backoffBaseMs: 1, backoffMaxMs: 1 },
    );
    const abort = new AbortController();
    let started = 0;
    const reads = [1, 2].map(() =>
      reader
        .read(
          undefined,
          async (trx) => {
            started++;
            return trx.raw('SELECT pg_sleep(10)');
          },
          { signal: abort.signal },
        )
        .catch((error) => error),
    );
    try {
      const deadline = Date.now() + 5000;
      while (started < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
      expect(started).toBe(2);
      abort.abort();
      for (const result of await Promise.all(reads)) expect(result).toBeInstanceOf(ReadAbortedError);
      expect(lane.running).toBe(0);
      expect(lane.queued).toBe(0);
      expect((await reader.read(undefined, async (trx) => trx.raw('SELECT 1 AS ok'))).value.rows[0].ok).toBe(
        1,
      );
      const backendDeadline = Date.now() + 3000;
      let active = 1;
      while (active && Date.now() < backendDeadline) {
        const { rows } = await db.raw<{ rows: { n: number }[] }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name='herd-part9-cancel'
           AND state='active' AND query LIKE '%pg_sleep(10)%'`,
        );
        active = rows[0].n;
        if (active) await new Promise((r) => setTimeout(r, 10));
      }
      expect(active).toBe(0);
    } finally {
      abort.abort();
      await Promise.all(reads);
      guard.stop();
      await pool.destroy();
    }
  });

  it('reports queue expiry independently of replica lag', async () => {
    const guard = new StartupDatabaseSourceGuard(() => readDatabaseReplicationState(db), 60000);
    await guard.start();
    const lane = new DatabaseReadAdmission(1, { maxQueued: 2, maxQueueWaitMs: 20 });
    let finish!: () => void;
    const held = lane.run(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
    );
    await Promise.resolve();
    try {
      const reader = new ConsistentDatabaseReader(
        db,
        db,
        guard,
        lane,
        { maxWaitMs: 10, fallback: 'stale', backoffBaseMs: 1, backoffMaxMs: 1 },
      );
      await expect(reader.read(undefined, async () => 'never')).rejects.toBeInstanceOf(ReadAdmissionTimeoutError);
    } finally {
      finish();
      await held;
      guard.stop();
    }
  });

  it('replays a rejected foreign batch without acknowledging its cursor', async () => {
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await feed.poll();
    const cursor = feed.healthReport().cursor;
    let accepted: string | undefined;
    const delivered: bigint[] = [];
    feed.onBatch((batch) => {
      requireAcceptedDatabaseSource(batch.requiredReadVisibility, accepted);
      delivered.push(...batch.rows.map((row) => row.seq));
    });
    await db.raw(`UPDATE herd.eagle SET "huntStatus"='part9' WHERE id='101'`);
    expect(await feed.poll()).toBeUndefined();
    expect(feed.healthReport().cursor).toBe(cursor);
    expect(delivered).toEqual([]);
    accepted = feed.latestRequiredReadVisibility()?.databaseSourceId;
    expect(await feed.poll()).toBeDefined();
    expect(delivered.length).toBeGreaterThan(0);
    await feed.stop();
  });

  it('waits for an in-flight poll to settle and prevents post-stop bootstrap acknowledgement', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const feed = new ChangeJournalReader(
      {
        transaction: async (work, options) => {
          const result = await db.transaction(work, options);
          await gate;
          return result;
        },
      },
      { pollMs: 1000, pageSize: 100 },
    );
    const poll = feed.poll();
    let stopped = false;
    const stop = feed.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release();
    await stop;
    await poll;
    expect(feed.healthReport().cursor).toBeNull();
  });
});
