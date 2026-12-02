import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PendingBoardUpdates } from '../src/stored-board-data/pending-board-updates';
import type { Knex } from 'knex';
import {
  ChangeJournalReader,
  type ChangeJournalDatabase,
  MAX_ROWS_PER_POLL,
} from '../src/change-journal/change-journal-reader';
import { QueryDependencyIndex, type IndexedQuerySubscriber } from '../src/registry/board-registry';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

/**
 * The keyed change feed against PostgreSQL 14: `board.change_log` is written by the triggers inside every source
 * write; the feed reads it on the primary with a cursor, watched transactions and an LSN fence (§9.5, T9).
 */
const db = createTestKnex();
let feed: ChangeJournalReader;

beforeAll(async () => {
  await loadHerdFixture(db);
  feed = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 1000 });
  await feed.poll(); // bootstrap at the end of the log
});

afterAll(async () => {
  await db.destroy();
});

describe('ChangeFeed', () => {
  it.each([true, false])(
    'retries the full pending-update scope after notification failure (known coverage: %s)',
    async (knownCoverage) => {
      const notificationError = new Error('pending-update owner unavailable');
      const reportError = vi.fn(() => {
        throw new Error('reporter unavailable');
      });
      const candidate = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 }, Date.now, reportError);
      const scopes: PendingBoardUpdates[] = [];
      let fail = true;
      candidate.onPendingBoardUpdatesChange((scope) => {
        if (scope.pending && fail) {
          throw notificationError;
        }
      });
      candidate.onPendingBoardUpdatesChange((scope) => {
        scopes.push(scope);
      });
      await candidate.poll();
      const queued = await db.raw<{ rows: { scope_complete: boolean; scope_keys: string[] | null }[] }>(
        `INSERT INTO board.queued_row_refresh(kind,eagle_ids,source,reason)
       VALUES(0,?::text[],'test-scope-retry','manual') RETURNING scope_complete,scope_keys`,
        [knownCoverage ? [ID.e1] : null],
      );
      expect(queued.rows[0].scope_complete).toBe(knownCoverage);
      try {
        await candidate.poll();
        expect(scopes.at(-1)).toEqual({
          pending: true,
          unknown: !knownCoverage,
          keys: queued.rows[0].scope_keys ?? [],
        });
        expect(candidate.healthReport().projectionPending).toBe(true);
        expect(candidate.requiresReconciliation()).toBe(true);
        expect(candidate.isJournalTrackingAvailable()).toBe(false);
        expect(reportError).toHaveBeenCalledWith(notificationError);
        fail = false;
        await candidate.poll();
        expect(scopes.at(-1)).toEqual(scopes.at(-2));
        expect(candidate.requiresReconciliation()).toBe(false);
        expect(candidate.isJournalTrackingAvailable()).toBe(true);
        const deliveries = scopes.length;
        await candidate.poll();
        expect(scopes).toHaveLength(deliveries);
      } finally {
        await db('board.queued_row_refresh').where({ source: 'test-scope-retry' }).delete();
      }
      await candidate.poll();
      expect(scopes.at(-1)).toEqual({ pending: false, unknown: false, keys: [] });
      expect(candidate.healthReport().projectionPending).toBe(false);
    },
  );

  it('reconciles a failed retention transition before establishing a new baseline', async () => {
    const candidate = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await candidate.poll();
    let attempts = 0;
    candidate.onTransition(({ reason }) => {
      if (reason === 'RETENTION_GAP' && ++attempts === 1) throw new Error('reset owner unavailable');
    });
    candidate.resetAfterRetentionGap();
    expect(candidate.snapshot().state).toBe('FEED_GAP');
    expect(candidate.healthReport().state).toBe('FEED_GAP');
    expect(candidate.latestRequiredReadVisibility()).toBeUndefined();
    expect(candidate.requiresReconciliation()).toBe(true);
    await candidate.poll();
    expect(attempts).toBe(2);
    expect(candidate.snapshot().state).toBe('CURRENT');
    expect(candidate.requiresReconciliation()).toBe(false);
  });

  it.each(['retention reset', 'shutdown'] as const)(
    'does not acknowledge an older in-flight poll after %s',
    async (action) => {
      let hold = false;
      let release!: () => void;
      let finishedReading!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const readFinished = new Promise<void>((resolve) => {
        finishedReading = resolve;
      });
      const candidate = new ChangeJournalReader(
        {
          transaction: async (work, options) => {
            const result = await db.transaction(work, options);
            if (hold) {
              finishedReading();
              await held;
            }
            return result;
          },
        },
        { pollMs: 1000, pageSize: 100 },
      );
      await candidate.poll();
      const before = candidate.snapshot();
      await db.raw(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys)
        VALUES(0,?,'U',ARRAY['test:in-flight-reset'])`,
        [ID.e1],
      );
      const delivered = vi.fn();
      candidate.onBatch(delivered);
      hold = true;
      const poll = candidate.poll();
      await readFinished;
      let stopping: Promise<void> | undefined;
      try {
        if (action === 'retention reset') candidate.resetAfterRetentionGap();
        else stopping = candidate.stop();
        expect(candidate.snapshot().baselineGeneration).toBe(before.baselineGeneration + 1);
      } finally {
        release();
        await poll;
        await stopping;
        await db.raw(`DELETE FROM board.change_log WHERE keys=ARRAY['test:in-flight-reset']`);
      }
      expect(delivered).not.toHaveBeenCalled();
      expect(candidate.snapshot().inProgress).toBe(false);
      if (action === 'retention reset') {
        expect(candidate.snapshot().lastAcknowledgedJournalSequence).toBeNull();
        expect(candidate.snapshot().state).toBe('FEED_GAP');
        expect(candidate.latestRequiredReadVisibility()).toBeUndefined();
        hold = false;
        await candidate.poll();
        expect(candidate.snapshot().state).toBe('CURRENT');
      } else {
        expect(candidate.snapshot().lastAcknowledgedJournalSequence).toBe(
          before.lastAcknowledgedJournalSequence,
        );
        expect(candidate.latestRequiredReadVisibility()).toEqual(before.requiredReadVisibility);
      }
    },
  );

  it('delivers bank VIEW events with their source identity and read visibility', async () => {
    const candidate = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await candidate.poll();
    const before = candidate.latestRequiredReadVisibility()!;
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys,impact)
      VALUES(1,?,'U',ARRAY['test:bank-view'],2)`,
      [ID.e1],
    );
    try {
      const batch = await candidate.poll();
      expect(batch?.rows).toContainEqual(
        expect.objectContaining({
          kind: 'lab-bank-item',
          eagleId: ID.e1,
          op: 'update',
          impact: ['item-views'],
        }),
      );
      expect(batch?.requiredReadVisibility.databaseSourceId).toBe(before.databaseSourceId);
      expect(batch?.requiredReadVisibility.observedOnStandby).toBe(false);
      expect(batch!.requiredReadVisibility.lsn).toBeGreaterThanOrEqual(before.lsn);
      expect(batch!.requiredReadVisibility.xmax).toBeGreaterThanOrEqual(before.xmax);
    } finally {
      await db.raw(`DELETE FROM board.change_log WHERE keys=ARRAY['test:bank-view']`);
    }
  });

  it.each(['snapshot', 'healthReport'] as const)(
    'keeps %s state and availability coherent across a freshness deadline',
    async (method) => {
      let reads = 0;
      let boundary = false;
      const readsBeforeExpiry = method === 'snapshot' ? 1 : 2;
      const local = new ChangeJournalReader(db, { pollMs: 100, pageSize: 1000, maxJournalAgeMs: 1000 }, () =>
        !boundary ? 0 : ++reads <= readsBeforeExpiry ? 1000 : 1001,
      );
      await local.poll();
      boundary = true;
      const report = local[method]();
      expect(report.state).toBe(method === 'snapshot' ? 'CURRENT' : 'HEALTHY');
      expect(report.available).toBe(true);
    },
  );
  it.each([
    { kind: 9, impact: 3 },
    { kind: 0, impact: 0 },
    { kind: 0, impact: 8 },
  ])(
    'does not acknowledge an unsupported journal discriminant %j and replays after correction',
    async ({ kind, impact }) => {
      const candidate = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 100 });
      await candidate.poll();
      const before = candidate.snapshot().lastAcknowledgedJournalSequence;
      const delivered: bigint[] = [];
      candidate.onBatch((batch) => {
        delivered.push(...batch.rows.map((row) => row.seq));
      });
      const inserted = await db.raw<{ rows: { seq: string }[] }>(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys,impact) VALUES(?,1,'U',ARRAY['test:invalid-protocol'],?) RETURNING seq`,
        [kind, impact],
      );
      const seq = inserted.rows[0].seq;
      try {
        await candidate.poll();
        expect(candidate.snapshot().lastAcknowledgedJournalSequence).toBe(before);
        expect(delivered).toEqual([]);
        expect(candidate.healthReport().lastError).toBeDefined();
        await db.raw('UPDATE board.change_log SET kind=0,impact=3 WHERE seq=?', [seq]);
        await candidate.poll();
        expect(delivered).toContain(BigInt(seq));
        expect(candidate.snapshot().lastAcknowledgedJournalSequence).toBe(BigInt(seq));
      } finally {
        await db.raw('DELETE FROM board.change_log WHERE seq=?', [seq]);
      }
    },
  );

  it('expires trust while a poll is in flight and publishes its cursor only after completion', async () => {
    let held = false;
    let now = 10_000;
    let release = () => undefined as void;
    const completion = new Promise<void>((resolve) => {
      release = resolve;
    });
    const candidate = new ChangeJournalReader(
      {
        transaction: async (work, options) => {
          const read = await db.transaction(work, options);
          if (held) await completion;
          return read;
        },
      },
      { pollMs: 50, pageSize: 100, maxJournalAgeMs: 100 },
      () => now,
    );
    await candidate.poll();
    const cursor = candidate.healthReport().cursor;
    held = true;
    const poll = candidate.poll();
    now += 101;
    expect(candidate.snapshot()).toMatchObject({ available: false, inProgress: true });
    expect(candidate.healthReport().cursor).toBe(cursor);
    release();
    await poll;
    expect(candidate.isJournalTrackingAvailable()).toBe(true);
  });

  it('preserves cursor and baseline through five poll errors, gates aged reads, then delivers the committed change', async () => {
    let fail = false;
    let now = 10_000;
    const candidate = new ChangeJournalReader(
      {
        transaction: async (work, options) => {
          if (fail) throw new Error('temporary database failure');
          return db.transaction(work, options);
        },
      },
      { pollMs: 50, pageSize: 100, maxJournalAgeMs: 100 },
      () => now,
    );
    const health: boolean[] = [];
    candidate.onTransition(({ reason, snapshot }) => {
      if (reason === 'FRESHNESS_CHANGED') {
        health.push(snapshot.available);
      }
    });
    await candidate.poll();
    const before = candidate.snapshot();
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys) VALUES(0,1,'U',ARRAY['test:transient'])`,
    );
    fail = true;
    for (let i = 0; i < 5; i++) await candidate.poll();
    expect(candidate.snapshot()).toMatchObject({
      available: true,
      lastAcknowledgedJournalSequence: before.lastAcknowledgedJournalSequence,
      baselineGeneration: before.baselineGeneration,
    });
    expect(health).toEqual([true]);
    now += 101;
    await candidate.poll();
    expect(candidate.isJournalTrackingAvailable()).toBe(false);
    fail = false;
    expect((await candidate.poll())?.rows).toContainEqual(
      expect.objectContaining({ keys: ['test:transient'] }),
    );
    expect(candidate.snapshot().baselineGeneration).toBe(before.baselineGeneration);
    expect(health).toEqual([true, false, true]);
    await db.raw(`DELETE FROM board.change_log WHERE keys=ARRAY['test:transient']`);
  });

  it('continues byte-limited pages without acknowledging unread rows as current', async () => {
    const candidate = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 100, maxPollBytes: 2048 });
    await candidate.poll();
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys) SELECT 0,1,'U',ARRAY['test:bytes',repeat('x',100)] FROM generate_series(1,23)`,
    );
    const delivered = new Set<bigint>();
    try {
      for (let i = 0; i < 30; i++) {
        const page = await candidate.poll();
        expect(candidate.lastPollBytes).toBeLessThanOrEqual(2048);
        for (const row of page?.rows ?? []) delivered.add(row.seq);
        if (delivered.size < 23) expect(candidate.isJournalTrackingAvailable()).toBe(false);
        else break;
      }
      expect(delivered.size).toBe(23);
      expect(candidate.isJournalTrackingAvailable()).toBe(true);
    } finally {
      await db.raw(`DELETE FROM board.change_log WHERE keys[1]='test:bytes'`);
    }
  });

  it('four feeds retain overlapping late transactions without resetting a newer watch for an already delivered prune', async () => {
    const pool = createTestKnex(8);
    const first = await pool.transaction();
    const second = await pool.transaction();
    const candidates = Array.from(
      { length: 4 },
      () => new ChangeJournalReader(pool, { pollMs: 1000, pageSize: 10 }),
    );
    try {
      await first.raw(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys,at) VALUES(0,1,'U',ARRAY['test:overlap'],now()-interval '2 days')`,
      );
      await second.raw(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys,at) VALUES(0,2,'U',ARRAY['test:overlap'],now()-interval '2 days')`,
      );
      await pool.raw(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys) VALUES(0,3,'U',ARRAY['test:overlap'])`,
      );
      await Promise.all(candidates.map((candidate) => candidate.poll()));
      await first.commit();
      const pages = await Promise.all(candidates.map((candidate) => candidate.poll()));
      expect(pages.every((page) => page?.rows.some((row) => row.eagleId === '1'))).toBe(true);
      // Only the already delivered first transaction is pruned. Its xid is below the second writer's;
      // the retention generation must not reset unrelated newer watches during bounded cleanup.
      await pool.raw('SELECT board.delete_old_change_log_rows()');
      const gaps = candidates.map(() => 0);
      candidates.forEach((candidate, i) =>
        candidate.onTransition(({ reason }) => {
          if (reason === 'RETENTION_GAP') {
            gaps[i] += 1;
          }
        }),
      );
      await Promise.all(candidates.map((candidate) => candidate.poll()));
      expect(gaps).toEqual([0, 0, 0, 0]);
      await second.commit();
      const secondPages = await Promise.all(candidates.map((candidate) => candidate.poll()));
      expect(secondPages.every((page) => page?.rows.some((row) => row.eagleId === '2'))).toBe(true);
      expect(candidates.every((candidate) => candidate.isJournalTrackingAvailable())).toBe(true);
      expect(gaps).toEqual([0, 0, 0, 0]);
    } finally {
      if (!first.isCompleted()) await first.rollback();
      if (!second.isCompleted()) await second.rollback();
      await pool.raw(`DELETE FROM board.change_log WHERE keys=ARRAY['test:overlap']`);
      await pool.destroy();
    }
    await feed.poll();
    await feed.poll();
  });

  it('bounds non-divisible normal pages exactly and continues without losing rows', async () => {
    const candidate = new ChangeJournalReader(db, {
      pollMs: 10_000,
      pageSize: 997,
      maxPollBytes: 128 * 1024 * 1024,
      maxPollMs: 30_000,
    });
    await candidate.poll();
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys) SELECT 0, 1, 'U', ARRAY['test:bounded'] FROM generate_series(1,?)`,
      [MAX_ROWS_PER_POLL + 3],
    );
    expect((await candidate.poll())?.rows).toHaveLength(MAX_ROWS_PER_POLL);
    expect((await candidate.poll())?.rows).toHaveLength(3);
    await db.raw(`DELETE FROM board.change_log WHERE keys=ARRAY['test:bounded']`);
  });

  it('pages a late transaction across polls while retaining every unread obligation', async () => {
    const late = await db.transaction();
    try {
      await late.raw(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys) SELECT 0, 1, 'U', ARRAY['test:late-bounded'] FROM generate_series(1,?)`,
        [MAX_ROWS_PER_POLL + 3],
      );
      await db.raw(
        `INSERT INTO board.change_log(kind,eagle_id,op,keys) VALUES(0,2,'U',ARRAY['test:late-bounded'])`,
      );
      const candidate = new ChangeJournalReader(db, {
        pollMs: 10_000,
        pageSize: 997,
        maxPollBytes: 128 * 1024 * 1024,
        maxPollMs: 30_000,
      });
      await candidate.poll();
      await late.commit();
      const delivered = new Set<bigint>();
      for (let index = 0; index < 4; index += 1) {
        const batch = await candidate.poll();
        expect(batch?.rows.length ?? 0).toBeLessThanOrEqual(MAX_ROWS_PER_POLL);
        for (const row of batch?.rows ?? []) delivered.add(row.seq);
      }
      expect(delivered.size).toBe(MAX_ROWS_PER_POLL + 3);
    } finally {
      if (!late.isCompleted()) await late.rollback();
      await db.raw(`DELETE FROM board.change_log WHERE keys=ARRAY['test:late-bounded']`);
    }
  });

  it('reports pending repair without an outage, and retention gaps to consumers, then recovers through a new baseline', async () => {
    const candidate = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 1000 });
    const health: boolean[] = [];
    candidate.onTransition(({ reason, snapshot }) => {
      if (reason === 'FRESHNESS_CHANGED') {
        health.push(snapshot.available);
      }
    });
    await candidate.poll();
    await db.raw(
      `INSERT INTO board.queued_row_refresh(kind,eagle_ids,source,reason) VALUES(0, ARRAY[1]::text[], 'test-health','manual')`,
    );
    await candidate.poll();
    // projection lag is reported, never an outage: a reset per queued repair row stormed every board (A/B 2026-11-18)
    expect(candidate.healthReport()).toMatchObject({
      healthy: true,
      available: true,
      projectionPending: true,
    });
    await db.raw(`DELETE FROM board.queued_row_refresh WHERE source='test-health'`);
    await candidate.poll();
    expect(candidate.healthReport()).toMatchObject({ healthy: true, projectionPending: false });
    await db.raw(
      `INSERT INTO board.change_log(kind,eagle_id,op,keys,at) VALUES(0,1,'U',ARRAY['test:pruned'], now()-interval '2 days')`,
    );
    await db.raw('SELECT board.delete_old_change_log_rows()');
    expect(await candidate.poll()).toBeUndefined();
    expect(candidate.healthReport().healthy).toBe(false);
    expect(candidate.healthReport().cursor).toBeNull();
    await candidate.poll();
    expect(candidate.healthReport().healthy).toBe(true);
    expect(health).toEqual([true, false, true]);
  });
  it('does not publish bootstrap state until transaction completion succeeds', async () => {
    let fail = true;
    const faultDb: ChangeJournalDatabase = {
      transaction: async (work, options) => {
        const value = await db.transaction(work, options);
        if (fail) throw new Error('transaction completion failed');
        return value;
      },
    };
    const candidate = new ChangeJournalReader(faultDb, { pollMs: 10_000, pageSize: 1000 });
    await candidate.poll();
    expect(candidate.healthReport().cursor).toBeNull();
    expect(candidate.latestRequiredReadVisibility()).toBeUndefined();
    expect(candidate.healthReport().healthy).toBe(false);
    fail = false;
    await candidate.poll();
    expect(candidate.healthReport().cursor).not.toBeNull();
    expect(candidate.latestRequiredReadVisibility()).toBeDefined();
  });

  it('replays a read whose transaction completion failed without advancing its cursor', async () => {
    let fail = false;
    const faultDb: ChangeJournalDatabase = {
      transaction: async (work, options) => {
        const value = await db.transaction(work, options);
        if (fail) throw new Error('transaction completion failed');
        return value;
      },
    };
    const candidate = new ChangeJournalReader(faultDb, { pollMs: 10_000, pageSize: 1000 });
    await candidate.poll();
    const cursor = candidate.healthReport().cursor;
    const fence = candidate.latestRequiredReadVisibility();
    await db.raw(`UPDATE herd.eagle SET remark = 'completion-replay' WHERE id = ?`, [ID.e1]);
    fail = true;
    expect(await candidate.poll()).toBeUndefined();
    expect(candidate.healthReport().cursor).toBe(cursor);
    expect(candidate.latestRequiredReadVisibility()).toEqual(fence);
    fail = false;
    expect((await candidate.poll())?.rows.map((row) => row.eagleId)).toContain(ID.e1);
    expect(candidate.healthReport().healthy).toBe(true);
    await feed.poll();
  });

  it('retries failed registry delivery, serves other listeners and stays unhealthy until acknowledgement', async () => {
    const candidate = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 1000 });
    await candidate.poll();
    const cursor = candidate.healthReport().cursor;
    const registry = new QueryDependencyIndex();
    let fail = true;
    let scheduled = 0;
    let otherDeliveries = 0;
    const consumer: IndexedQuerySubscriber = {
      keys: [`eagle:${ID.e1}`],
      notify: () => {
        if (fail) throw new Error('consumer unavailable');
        scheduled += 1;
      },
    };
    registry.register(consumer);
    candidate.onBatch((batch) => {
      registry.dispatch(batch);
    });
    candidate.onBatch(() => {
      otherDeliveries += 1;
    });
    await db.raw(`UPDATE herd.eagle SET remark = 'delivery-replay' WHERE id = ?`, [ID.e1]);
    expect(await candidate.poll()).toBeUndefined();
    expect(otherDeliveries).toBe(1);
    expect(candidate.healthReport()).toMatchObject({ cursor, healthy: false, rowsSeen: 0 });
    fail = false;
    expect((await candidate.poll())?.rows.map((row) => row.eagleId)).toContain(ID.e1);
    expect(scheduled).toBe(1);
    expect(candidate.healthReport().healthy).toBe(true);
    expect(await candidate.poll()).toBeUndefined();
    expect(scheduled).toBe(1);
    await feed.poll();
  });

  it('starts at the end of the log and reports nothing from the past', async () => {
    expect(await feed.poll()).toBeUndefined();
    expect(feed.healthReport().healthy).toBe(true);
  });

  it('delivers a fox rename as one row per eagle with the fox tag and the primary fence', async () => {
    await db.raw(`UPDATE herd.fox SET name = 'Den One!' WHERE id = ?`, [ID.f1]);
    const batch = await feed.poll();
    expect(batch).toBeDefined();
    const eagles = batch!.rows.map((row) => row.eagleId).sort();
    expect(eagles).toEqual([ID.e1, ID.e2, ID.e4]); // den1: e1, e2 and the moose-less e4
    for (const row of batch!.rows) expect(row.keys).toContain(`fox:${ID.f1}`);
    expect(batch!.requiredReadVisibility.observedOnStandby).toBe(false);
    expect(batch!.requiredReadVisibility.lsn > 0n).toBe(true);
  });

  it('carries old and new tags when an eagle moves to another fox', async () => {
    await db.raw(`UPDATE herd.eagle SET "foxId" = 'den2' WHERE id = ?`, [ID.e2]);
    const batch = await feed.poll();
    const row = batch!.rows.find((r) => r.eagleId === ID.e2)!;
    expect(row.keys).toContain(`fox:${ID.f1}`);
    expect(row.keys).toContain(`fox:${ID.f2}`);
    await db.raw(`UPDATE herd.eagle SET "foxId" = 'den1' WHERE id = ?`, [ID.e2]);
    await feed.poll();
  });

  it('does not lose a transaction that commits after a later one was already read (T9)', async () => {
    // transaction A takes its change_log seq first but commits last
    const a = await db.transaction();
    await a.raw(`UPDATE herd.eagle SET remark = 'A' WHERE id = ?`, [ID.e1]);
    await db.raw(`UPDATE herd.eagle SET remark = 'B' WHERE id = ?`, [ID.e3]);
    const first = await feed.poll(); // sees B, watches A
    expect(first!.rows.map((r) => r.eagleId)).toEqual([ID.e3]);
    expect(feed.healthReport().watchedTransactions).toBeGreaterThan(0);
    await a.commit();
    const second = await feed.poll(); // the probe finds A's row below the cursor
    expect(second!.rows.map((r) => r.eagleId)).toEqual([ID.e1]);
    // A prior incomplete late read may defer another completed transaction until the following poll.
    expect(await feed.poll()).toBeUndefined();
    expect(feed.healthReport().watchedTransactions).toBe(0);
  });

  it('logs a preset selection edit as a kind-2 row carrying the preset tag', async () => {
    await db.raw(`UPDATE herd.preset SET "foxIds" = ARRAY['301']::varchar[] WHERE id = 'p1'`);
    const batch = await feed.poll();
    expect(batch!.rows).toHaveLength(1);
    expect(batch!.rows[0]).toMatchObject({ kind: 'finder-selection', keys: ['preset:p1'] });
  });

  it('delivers nothing for a rolled-back write and nothing for a write that changes no derived value', async () => {
    const rolled = await db.transaction();
    await rolled.raw(`UPDATE herd.fox SET name = 'never' WHERE id = ?`, [ID.f2]);
    await rolled.rollback();
    expect(await feed.poll()).toBeUndefined();
    await db.raw(`UPDATE herd.eagle SET remark = remark WHERE id = ?`, [ID.e3]); // same values: projector no-op
    expect(await feed.poll()).toBeUndefined();
  });

  it('marks a change of view-only data (the eagle document) as VIEW impact only, so no board refreshes', async () => {
    await db.raw(`UPDATE herd.eagle SET pelt = jsonb_build_object('revision', 7) WHERE id = ?`, [ID.e1]);
    const batch = await feed.poll();
    expect(batch!.rows).toHaveLength(1);
    expect(batch!.rows[0]).toMatchObject({ eagleId: ID.e1, impact: ['item-views'] });
  });

  it('marks a membership or label change as BOARD and VIEW impact', async () => {
    await db.raw(`UPDATE herd.eagle SET fang = 'blunt' WHERE id = ?`, [ID.e1]);
    const batch = await feed.poll();
    expect(batch!.rows[0]).toMatchObject({ eagleId: ID.e1, impact: ['board-results', 'item-views'] });
  });

  it('reaches the eagles of an owl when only its number changes (a CARD field), as VIEW impact', async () => {
    await db.raw(`UPDATE herd.owl SET number = 'O-1b' WHERE id = ?`, [ID.o1]);
    const batch = await feed.poll();
    expect(batch!.rows.map((r) => r.eagleId).sort()).toEqual([ID.e1, ID.e2, ID.e4]);
    for (const row of batch!.rows) expect(row.impact).toEqual(['item-views']);
  });

  it('relabels the eagles whose elephantIds name an elephant whose call sign changed', async () => {
    await db.raw(`UPDATE herd.eagle SET "elephantIds" = ?::jsonb WHERE id = ?`, [
      JSON.stringify([ID.el1]),
      ID.e2,
    ]);
    await feed.poll();
    await db.raw(`UPDATE herd.elephant SET "callSign" = 'Tusk II' WHERE id = ?`, [ID.el1]);
    const batch = await feed.poll();
    const e2 = batch!.rows.find((r) => r.eagleId === ID.e2);
    expect(e2).toMatchObject({ impact: ['board-results', 'item-views'] });
    const label = await db.raw(
      `SELECT elephant_call_signs FROM board.eagle_row WHERE kind = 0 AND eagle_id = ?`,
      [ID.e2],
    );
    expect(label.rows[0].elephant_call_signs).toEqual(['Tusk II']);
  });

  it('reaches the eagles of an essence when the essence is renamed (no writer signal before the trigger)', async () => {
    await db.raw(`UPDATE herd."mooseEssence" SET name = 'Basalt' WHERE id = 'ess1'`);
    const batch = await feed.poll();
    expect(batch!.rows.length).toBeGreaterThan(0);
    for (const row of batch!.rows) expect(row.impact).toEqual(['item-views']);
  });

  it('pages through a burst larger than the page size without losing or reordering rows', async () => {
    const small = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 2 });
    await small.poll();
    await db.raw(`UPDATE herd.eagle SET remark = 'burst ' || id WHERE id = ANY(?)`, [
      [ID.e1, ID.e2, ID.e3, ID.e5],
    ]);
    const batch = await small.poll();
    const ids = batch!.rows.map((r) => r.eagleId).sort();
    expect(ids).toEqual([ID.e1, ID.e2, ID.e3, ID.e5].sort());
    const seqs = batch!.rows.map((r) => r.seq);
    expect([...seqs].sort((a, b) => (a < b ? -1 : 1))).toEqual(seqs);
    await feed.poll();
  });

  it('a restarted consumer starts at the end of the log: what it missed is covered by the re-reads on start', async () => {
    await db.raw(`UPDATE herd.eagle SET remark = 'before restart' WHERE id = ?`, [ID.e3]);
    const restarted = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 1000 });
    expect(await restarted.poll()).toBeUndefined(); // bootstrap: the cursor is the end of the log
    expect(restarted.latestRequiredReadVisibility()).toBeDefined(); // every entry opened after this reads at or past this fence
    await db.raw(`UPDATE herd.eagle SET remark = 'after restart' WHERE id = ?`, [ID.e3]);
    expect((await restarted.poll())!.rows.map((r) => r.eagleId)).toEqual([ID.e3]);
    await feed.poll();
  });

  it('marks itself unhealthy when the database is unreachable and recovers', async () => {
    const broken = new ChangeJournalReader(db, { pollMs: 10_000, pageSize: 1000 });
    await broken.poll();
    await db.raw('ALTER TABLE board.change_log RENAME TO change_log_hidden');
    try {
      await broken.poll();
      expect(broken.healthReport().healthy).toBe(false);
      expect(broken.healthReport().lastError).toContain('change_log');
    } finally {
      await db.raw('ALTER TABLE board.change_log_hidden RENAME TO change_log');
    }
    await broken.poll();
    expect(broken.healthReport().healthy).toBe(true);
  });
});

export type { Knex };
