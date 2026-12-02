import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DatabaseReadAdmission,
  ReadAdmissionOverloadedError,
  ReadAdmissionWaitError,
} from '../src/consistency/database-read-admission';
import { loadServiceConfig } from '../src/config/service-config';
import { failureReasonOf } from '../src/diagnostics/error-reporting';
import { readFailure } from '../src/api/graphql/graphql-errors';
import type { Knex } from 'knex';
import type { DatabaseSourceGuard } from '../src/consistency/database-source-guard.types';
import { ConsistentDatabaseReader } from '../src/consistency/consistent-database-reader';
import {
  ReadAbortedError,
  ReadAdmissionTimeoutError,
} from '../src/consistency/consistent-database-reader.errors';

const deferred = () => Promise.withResolvers<void>();
afterEach(() => vi.useRealTimers());

describe('pod database read admission', () => {
  it('preserves typed overload, queue timeout and cancellation reasons through GraphQL', () => {
    for (const error of [
      new ReadAdmissionOverloadedError('full'),
      new ReadAdmissionTimeoutError('expired'),
      new ReadAbortedError('aborted'),
    ]) {
      expect(readFailure(error)).toMatchObject({
        extensions: { code: error.reason.toUpperCase(), reason: error.reason },
      });
    }
    const unrelated = new Error('unrelated');
    expect(readFailure(unrelated)).toBe(unrelated);
  });
  it('serves detail, first-paint, refresh, count and options attempts in arrival order', async () => {
    const gate = new DatabaseReadAdmission(1);
    const hold = deferred();
    const active = gate.run(() => hold.promise);
    const order: string[] = [];
    const kinds = ['refresh', 'count', 'detail', 'first-paint', 'options'];
    const reads = kinds.map((kind) =>
      gate.run(async () => {
        order.push(kind);
      }),
    );
    expect(gate.running).toBe(1);
    expect(gate.queued).toBe(kinds.length);
    hold.resolve();
    await Promise.all([active, ...reads]);
    expect(order).toEqual(kinds);
    expect(gate.running).toBe(0);
  });

  it('bounds active and pending work and rejects excess work immediately', async () => {
    const gate = new DatabaseReadAdmission(2, { maxQueued: 3, maxQueueWaitMs: 1000 });
    const hold = deferred();
    let running = 0,
      peak = 0;
    const work = async () => {
      running++;
      peak = Math.max(peak, running);
      await hold.promise;
      running--;
    };
    const reads = Array.from({ length: 5 }, () => gate.run(work));
    await expect(gate.run(work)).rejects.toBeInstanceOf(ReadAdmissionOverloadedError);
    expect(gate.queued).toBe(3);
    expect(gate.refusals).toBe(1);
    expect(failureReasonOf(new ReadAdmissionOverloadedError())).toBe('evaluation_overloaded');
    hold.resolve();
    await Promise.all(reads);
    expect(peak).toBe(2);
    expect(gate.running).toBe(0);
  });

  it('removes aborted waiters and their listeners and timers', async () => {
    vi.useFakeTimers();
    const gate = new DatabaseReadAdmission(1);
    const hold = deferred();
    const active = gate.run(() => hold.promise);
    const abort = new AbortController();
    const work = vi.fn(async () => undefined);
    const waiting = gate.run(work, { signal: abort.signal }).catch((error) => error);
    abort.abort();
    expect(await waiting).toMatchObject({ exitReason: 'aborted' });
    expect(gate.queued).toBe(0);
    expect(gate.cancellations).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    hold.resolve();
    await active;
    expect(work).not.toHaveBeenCalled();
  });

  it('releases exactly once when granted work is aborted before its continuation', async () => {
    const gate = new DatabaseReadAdmission(1);
    const abort = new AbortController();
    const work = vi.fn(async () => undefined);
    const read = gate.run(work, { signal: abort.signal }).catch((error) => error);
    abort.abort();
    expect(await read).toBeInstanceOf(ReadAdmissionWaitError);
    expect(work).not.toHaveBeenCalled();
    expect(gate.running).toBe(0);
    await expect(gate.run(async () => 42)).resolves.toBe(42);
    expect(gate.running).toBe(0);
  });

  it('releases after synchronous throws and asynchronous failures repeatedly', async () => {
    const gate = new DatabaseReadAdmission(1);
    for (let i = 0; i < 20; i++) {
      await expect(
        gate.run(() => {
          throw new Error('sync');
        }),
      ).rejects.toThrow('sync');
      await expect(
        gate.run(async () => {
          throw new Error('async');
        }),
      ).rejects.toThrow('async');
      expect(gate.running).toBe(0);
    }
  });

  it('expires at the caller deadline and clears its timer', async () => {
    vi.useFakeTimers();
    const gate = new DatabaseReadAdmission(1);
    const hold = deferred();
    const active = gate.run(() => hold.promise);
    const waiting = gate.run(async () => undefined, { deadline: Date.now() + 10 }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(10);
    expect(await waiting).toMatchObject({ exitReason: 'deadline' });
    expect(gate.expirations).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    hold.resolve();
    await active;
  });

  it('shutdown cancels active work, settles every waiter and rejects future work', async () => {
    vi.useFakeTimers();
    const gate = new DatabaseReadAdmission(1);
    const started = deferred();
    const active = gate.run(
      (signal) =>
        new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
          started.resolve();
        }),
    );
    await started.promise;
    const waiting = Array.from({ length: 100 }, () =>
      gate.run(async () => undefined).catch((error) => error),
    );
    gate.onModuleDestroy();
    gate.close();
    await active;
    expect((await Promise.all(waiting)).every((error) => error instanceof ReadAdmissionWaitError)).toBe(true);
    expect(gate.cancellations).toBe(100);
    expect(gate.running).toBe(0);
    expect(gate.queued).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await expect(gate.run(async () => undefined)).rejects.toMatchObject({ exitReason: 'aborted' });
  });
});

describe('read admission pool capacity', () => {
  const url = 'postgres://postgres@localhost/postgres';
  it.each([1, 2, 8])('derives active capacity from a pool of %i', (pool) => {
    expect(
      loadServiceConfig({ HERD_PG_URL: url, HERD_PG_POOL_MAX: String(pool) }).database.readConcurrency,
    ).toBe(Math.max(1, pool - 1));
  });
  it.each([undefined, 'postgres://postgres@replica/postgres'])(
    'handles shared and separate pools (%s)',
    (primary) => {
      const config = loadServiceConfig({
        HERD_PG_URL: url,
        HERD_PG_PRIMARY_URL: primary,
        HERD_PG_POOL_MAX: '4',
        HERD_PG_PRIMARY_POOL_MAX: '10',
      });
      expect(config.database.readConcurrency).toBe(3);
      expect(() =>
        loadServiceConfig({ HERD_PG_URL: url, HERD_PG_POOL_MAX: '4', HERD_READ_CONCURRENCY: '4' }),
      ).toThrow('HERD_READ_CONCURRENCY');
    },
  );
});

describe('fenced attempts share admission', () => {
  const database = (standby: boolean) => ({
    client: { acquireConnection: vi.fn(async () => ({})), releaseConnection: vi.fn(async () => undefined) },
    raw: () => ({
      connection: async () => ({
        rows: [{ standby, lsn: '0/10', system_id: 'S', timeline: 1, server_address: 'r' }],
      }),
    }),
    transaction: vi.fn(async (work: (trx) => Promise<unknown>) =>
      work({ raw: async () => ({ rows: [{ xmin: '20', xmax: '30', lsn: '0/30' }] }) }),
    ),
  });
  const guard: DatabaseSourceGuard = {
    acceptedDatabaseSourceId: 'S/1',
    checkDatabaseSource: () => 'accepted',
    isVerificationCurrent: () => true,
    onVerificationAvailabilityChange: () => () => undefined,
    start: async () => undefined,
    stop: () => undefined,
  };
  const fence = { databaseSourceId: 'S/1', lsn: 0x20n, observedOnStandby: true, xmax: 10n };
  const options = { maxWaitMs: 1, fallback: 'primary' as const, backoffBaseMs: 1, backoffMaxMs: 1 };

  it('releases admission during replica backoff and uses the same FIFO for primary fallback', async () => {
    const replica = database(true),
      primary = database(false);
    const gate = new DatabaseReadAdmission(1);
    const sleeping = deferred(),
      wake = deferred(),
      hold = deferred(),
      occupied = deferred();
    let clock = 0;
    const reader = new ConsistentDatabaseReader(
      replica as unknown as Knex,
      primary as unknown as Knex,
      guard,
      gate,
      options,
      {
        now: () => clock,
        sleep: async () => {
          sleeping.resolve();
          await wake.promise;
          clock++;
        },
      },
    );
    const read = reader.read(fence, async () => 'fallback');
    await sleeping.promise;
    expect(gate.running).toBe(0);
    // A normal unfenced detail can use the only slot while another read waits for WAL.
    expect((await reader.read(undefined, async () => 'detail')).value).toBe('detail');
    const active = gate.run(async () => {
      occupied.resolve();
      await hold.promise;
    });
    await occupied.promise;
    wake.resolve();
    await vi.waitFor(() => expect(gate.queued).toBe(1));
    expect(primary.client.acquireConnection).not.toHaveBeenCalled();
    hold.resolve();
    await active;
    expect(await read).toMatchObject({
      value: 'fallback',
      replicationStateBeforeRead: { standby: false },
      snapshotVisibilityUpperBound: { lsn: 0x30n },
    });
    expect(primary.transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'repeatable read', readOnly: true }),
    );
    expect(gate.running).toBe(0);
  });

  it('classifies queued expiry and cancellation separately from lag and lineage', async () => {
    vi.useFakeTimers();
    const db = database(false);
    const gate = new DatabaseReadAdmission(1, { maxQueued: 2, maxQueueWaitMs: 10 });
    const reader = new ConsistentDatabaseReader(
      db as unknown as Knex,
      db as unknown as Knex,
      guard,
      gate,
      options,
    );
    const hold = deferred();
    const active = gate.run(() => hold.promise);
    const expired = reader.read(undefined, async () => 'never').catch((error) => error);
    const abort = new AbortController();
    const canceled = reader
      .read(undefined, async () => 'never', { signal: abort.signal })
      .catch((error) => error);
    abort.abort();
    expect(await canceled).toBeInstanceOf(ReadAbortedError);
    await vi.advanceTimersByTimeAsync(10);
    expect(await expired).toBeInstanceOf(ReadAdmissionTimeoutError);
    expect(db.client.acquireConnection).not.toHaveBeenCalled();
    hold.resolve();
    await active;
    expect(vi.getTimerCount()).toBe(0);
  });
});
