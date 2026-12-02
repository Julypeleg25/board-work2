import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardQuery, BoardResult, EagleView, FilterOptions, LIMITS } from '@herd/contract';
import { GraphQLError } from 'graphql';
import { Knex } from 'knex';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import type { RequiredReadVisibility } from '../src/consistency/read-visibility.types';
import { ConsistentDatabaseReader } from '../src/consistency/consistent-database-reader';
import { ReadAbortedError } from '../src/consistency/consistent-database-reader.errors';
import { isAcceptedDatabaseSource } from '../src/consistency/database-source-guard';
import type { DatabaseSourceGuard } from '../src/consistency/database-source-guard.types';
import {
  EntityVersionSubscriptionRegistry,
  EntityVersionReadResult,
} from '../src/eagles/entities/entity-version-subscriptions';
import { FilterOptionsResolver } from '../src/api/graphql/filter-options.resolver';
import { SelectedItemsResolver } from '../src/graphql/selected-items.resolver';
import { resolveSelectedItemsForRequest } from '../src/graphql/request-selected-items';
import { getSelectionDependencyKeys } from '../src/registry/selection-keys.utils';
import { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import {
  SelectedItemsLimitError,
  SelectedItemsStore,
  UnknownSelectedItemsError,
} from '../src/registry/selected-items-store';
import { RegistryEvaluators, SharedQueryRegistry } from '../src/registry/shared-query-registry';

const ids = (count: number, prefix = 'f') => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

const graphqlFailureCodeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof GraphQLError ? error.extensions['code'] : error;
  }
  return undefined;
};

// ---- S-P1-1: per-socket selection quota and releaseSelection ---------------------------------------------------

describe('SelectedItemsStore per-socket quota', () => {
  it('admits a schema-valid maximum-length selection at the default budget', () => {
    const selection = {
      presetIds: Array.from(
        { length: LIMITS.maxIdsPerQuery },
        (_, i) => 'p'.repeat(249) + String(i).padStart(6, '0'),
      ),
    };
    const store = new SelectedItemsStore(64 * 1024 * 1024);
    expect(store.define({}, selection).ids).toBe(LIMITS.maxIdsPerQuery);
  });
  it('limits the handles of one socket, charging selections another socket already interned', () => {
    const store = new SelectedItemsStore(1 << 24, { maxHandles: 2 });
    const other = {};
    const socket = {};
    store.define(other, { foxIds: ['1'] });
    store.define(other, { foxIds: ['2'] });
    expect(() => store.define(other, { foxIds: ['3'] })).toThrow(SelectedItemsLimitError);
    store.define(socket, { foxIds: ['1'] }); // already interned: still charged
    store.define(socket, { foxIds: ['2'] });
    store.define(socket, { foxIds: ['2'] }); // idempotent: no second charge
    expect(() => store.define(socket, { foxIds: ['3'] })).toThrow(SelectedItemsLimitError);
  });

  it('lets one socket define a full-size selection at the default budget', () => {
    const store = new SelectedItemsStore(64 * 1024 * 1024);
    const full = Array.from({ length: LIMITS.maxIdsPerQuery }, (_, i) => String(1_000_000_000 + i));
    expect(() => store.define({}, { foxIds: full })).not.toThrow();
  });

  it('allows a socket to reuse a selection already stored at pod capacity', () => {
    const store = new SelectedItemsStore(80_000);
    const socket = {};
    store.define(socket, { foxIds: ids(50, 'a') });
    expect(() => store.define(socket, { foxIds: ids(100, 'b') })).not.toThrow();
    expect(() => store.define({}, { foxIds: ids(100, 'b') })).not.toThrow(); // another socket has its own quota
  });

  it('frees a released handle and its quota, and a second release is a no-op', () => {
    const store = new SelectedItemsStore(1 << 24, { maxHandles: 1 });
    const socket = {};
    const { handle } = store.define(socket, { foxIds: ['1'] });
    expect(store.releaseHandle(socket, handle)).toBe(true);
    expect(store.releaseHandle(socket, handle)).toBe(false);
    expect(store.releaseHandle({}, handle)).toBe(false);
    expect(store.stats()).toEqual({ selections: 0, bytes: 0, holders: 0 });
    expect(() => store.resolve(socket, handle)).toThrow(UnknownSelectedItemsError);
    store.define(socket, { foxIds: ['2'] }); // the quota slot is free again
    store.release(socket); // socket close after a release: nothing is dropped twice
    expect(store.stats().selections).toBe(0);
  });

  it('keeps a selection another holder still holds when one socket releases its handle', () => {
    const store = new SelectedItemsStore(1 << 24);
    const a = {};
    const b = {};
    const { handle } = store.define(a, { foxIds: ['1'] });
    store.define(b, { foxIds: ['1'] });
    store.releaseHandle(a, handle);
    expect(store.resolve(b, handle).ids).toBe(1);
  });

  it('serves releaseSelection over a socket only, validating the handle', () => {
    const store = new SelectedItemsStore(1 << 24);
    const resolver = new SelectedItemsResolver(store);
    const socket = {};
    const { handle } = resolver.defineSelection({ connection: socket }, { foxIds: ['1'] });
    expect(resolver.releaseSelection({ connection: socket }, handle)).toBe(true);
    expect(resolver.releaseSelection({ connection: socket }, handle)).toBe(false);
    expect(
      graphqlFailureCodeOf(() => resolver.releaseSelection({ connection: socket }, 'x'.repeat(10_000))),
    ).toBe('BAD_USER_INPUT');
    expect(graphqlFailureCodeOf(() => resolver.releaseSelection({}, handle))).toBe('WEBSOCKET_ONLY');
  });
});

// ---- S-P2-1 / S-P2-2: handle validation and the request id budget -------------------------------------------

describe('selection handles at the GraphQL boundary', () => {
  it('validates the filter-options handle and never echoes a handle in UNKNOWN_SELECTION', async () => {
    const store = new SelectedItemsStore(1 << 24);
    const optionsNow = vi.fn(async () => ({}) as FilterOptions);
    const resolver = new FilterOptionsResolver({ optionsNow } as unknown as SharedQueryRegistry, store);
    const socket = {};
    const long = 'h'.repeat(100_000);
    await expect(
      resolver.herdBoardFilters({ connection: socket }, { herdEnvironment: 'LOCAL', selectionHandle: long }),
    ).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    const unknown = 'not-a-defined-handle';
    const error = await resolver
      .herdBoardFilters({ connection: socket }, { herdEnvironment: 'LOCAL', selectionHandle })
      .catch((e) => e);
    expect(error).toBeInstanceOf(GraphQLError);
    expect((error as GraphQLError).extensions['code']).toBe('UNKNOWN_SELECTION');
    expect((error as GraphQLError).message).not.toContain(unknown);
    const { handle } = store.define(socket, { foxIds: ['1'] });
    await resolver.herdBoardFilters({ connection: socket }, { herdEnvironment: 'LOCAL', selectionHandle: handle });
    expect(optionsNow).toHaveBeenCalledTimes(1);
  });

  it('counts the ids behind a handle together with the filter ids', () => {
    const store = new SelectedItemsStore(1 << 30);
    const socket = {};
    const { handle } = store.define(socket, { foxIds: ids(LIMITS.maxIdsPerQuery) });
    const context = { connection: socket };
    expect(() => resolveSelectedItemsForRequest(store, context, {}, undefined, handle, 0)).not.toThrow();
    expect(
      graphqlFailureCodeOf(() => resolveSelectedItemsForRequest(store, context, {}, undefined, handle, 1)),
    ).toBe('BAD_USER_INPUT');
  });
});

// ---- A-P1-3: a shared entry holds its interned selection ------------------------------------------------------

describe('SharedQueryRegistry entries as selection holders', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps the interned selection counted while an idle entry retains it, and releases it when the entry closes', async () => {
    vi.useFakeTimers();
    const store = new SelectedItemsStore(1 << 24);
    const feed = {
      onBatch: () => () => undefined,
      latestFence: () => ({ lineage: 'L1', lsn: 1n, observedOnStandby: false, xmax: 0n }),
    } as unknown as ChangeJournalReader;
    const result: BoardResult = {
      total: 0,
      limit: 10,
      eagleIds: [],
      rootGroupIds: [],
      groups: {},
    } as unknown as BoardResult;
    const evaluators: RegistryEvaluators = {
      board: async (q) => ({
        value: result,
        databaseSourceId: 'L1',
        lsn: 1n,
        keys: getSelectionDependencyKeys(q.selection),
      }),
      count: async () => ({ value: 0, databaseSourceId: 'L1', lsn: 1n, keys: [] }),
      options: async () => ({ value: {} as FilterOptions, databaseSourceId: 'L1', lsn: 1n, keys: [] }),
      onError: () => undefined,
    };
    const entryOptions = {
      minRefreshMs: 0,
      retryBaseMs: 10,
      retryMaxMs: 10,
      maxFailures: 2,
      idleTtlMs: 1000,
    };
    const registry = new SharedQueryRegistry(
      feed,
      { board: entryOptions, count: entryOptions, options: entryOptions, maxEntries: 10 },
      evaluators,
      store,
    );
    const socket = {};
    const { handle } = store.define(socket, { foxIds: ['1', '2'] });
    const { selection, keys } = store.resolve(socket, handle);
    const query: BoardQuery = {
      herdEnvironment: 'LOCAL',
      selection,
      filters: {},
      groupBy: [],
      sort: { field: 'EAGLE_ID', direction: 'ASC' },
      limit: 10,
    };
    const unsubscribe = registry.openBoard({ query, keys }, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    unsubscribe(); // the entry idles
    store.release(socket); // the socket closes
    expect(store.stats()).toMatchObject({ selections: 1, holders: 1 });
    await vi.advanceTimersByTimeAsync(1000); // idle expiry closes the entry
    expect(store.stats()).toEqual({ selections: 0, bytes: 0, holders: 0 });
  });
});

// ---- C-P1-4: cancel only while the statement runs, never after the connection is released ---------------------

describe('FencedReader cancellation', () => {
  const createCancelableReaderDatabase = (cancellationFailure?: Error) => {
    const order: string[] = [];
    let finishWork: () => void = () => undefined;
    let finishCancel: () => void = () => undefined;
    const raw = vi.fn((sql: string) => {
      if (sql.includes('pg_cancel_backend')) {
        order.push('cancel:start');
        if (cancellationFailure !== undefined) return Promise.reject(cancellationFailure);
        return new Promise<void>((resolve) => {
          finishCancel = () => {
            order.push('cancel:done');
            resolve();
          };
        });
      }
      const position = {
        rows: [{ standby: true, lsn: '0/10', system_id: 'S', timeline: 1, server_address: 'r' }],
      };
      return { connection: () => Promise.resolve(position) };
    });
    const connection = { processID: 42, __knex__disposed: '', end: () => raw('pg_cancel_backend') };
    const db = {
      raw,
      client: {
        acquireConnection: async () => connection,
        releaseConnection: async () => {
          order.push('release');
        },
      },
      transaction: async (work: (trx) => Promise<unknown>) =>
        work({ raw: async () => ({ rows: [{ xmin: '1', xmax: '2', lsn: '0/20' }] }) }),
    } as unknown as Knex;
    const workDone = new Promise<void>((resolve) => (finishWork = resolve));
    return {
      db,
      raw,
      order,
      connection,
      workDone,
      finish: () => finishWork(),
      finishCancel: () => finishCancel(),
    };
  };

  const guard: DatabaseSourceGuard = {
    acceptedDatabaseSourceId: 'S/1',
    checkDatabaseSource: () => 'accepted',
    isVerificationCurrent: () => true,
    onVerificationAvailabilityChange: () => () => undefined,
    start: async () => undefined,
    stop: () => undefined,
  };
  const admission = (): DatabaseReadAdmission => new DatabaseReadAdmission(1);
  const options = { maxWaitMs: 1000, fallback: 'stale' as const, backoffBaseMs: 1, backoffMaxMs: 1 };

  it('disposes a session whose termination fails and preserves that failure in the abort cause', async () => {
    const terminationError = new Error('driver termination failed');
    const { db, connection, order, workDone, finish } = createCancelableReaderDatabase(terminationError);
    const report = vi.fn();
    const reader = new ConsistentDatabaseReader(db, db, guard, admission(), options, {
      reportCancellationFailure: report,
    });
    const abort = new AbortController();
    const read = reader
      .read(undefined, () => workDone, { signal: abort.signal })
      .catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 0));
    abort.abort();
    finish();
    const result = await read;
    expect(result).toBeInstanceOf(ReadAbortedError);
    if (result instanceof ReadAbortedError) {
      expect(result.cause).toBeInstanceOf(AggregateError);
      if (result.cause instanceof AggregateError) expect(result.cause.errors).toContain(terminationError);
    }
    expect(connection.__knex__disposed).toBe('read cancelled');
    expect(report).toHaveBeenCalledWith(terminationError, 'replica');
    expect(order).toEqual(['cancel:start', 'release']);
  });

  it('keeps cancellation cleanup and its original cause when diagnostics also fail', async () => {
    const terminationError = new Error('driver termination failed');
    const { db, connection, order, workDone, finish } = createCancelableReaderDatabase(terminationError);
    const reportFailure = vi.fn(() => {
      throw new Error('diagnostics failed');
    });
    const reader = new ConsistentDatabaseReader(db, db, guard, admission(), options, {
      reportCancellationFailure: reportFailure,
    });
    const abort = new AbortController();
    const result = reader
      .read(undefined, () => workDone, { signal: abort.signal })
      .catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 0));
    abort.abort();
    finish();
    const failure = await result;
    expect(failure).toBeInstanceOf(ReadAbortedError);
    expect(failure).toMatchObject({
      cause: expect.objectContaining({ errors: expect.arrayContaining([terminationError]) }),
    });
    expect(reportFailure).toHaveBeenCalledWith(terminationError, 'replica');
    expect(connection.__knex__disposed).toBe('read cancelled');
    expect(order).toEqual(['cancel:start', 'release']);
  });

  it('snapshots the lag policy and accepts a named clock/backoff runtime', async () => {
    const { db, finish } = createCancelableReaderDatabase();
    let clock = 0;
    const suppliedPolicy = { ...options, maxWaitMs: 2 };
    const reader = new ConsistentDatabaseReader(db, db, guard, admission(), suppliedPolicy, {
      sleep: async (milliseconds) => {
        clock += milliseconds;
      },
      now: () => clock,
    });
    suppliedPolicy.maxWaitMs = 0;
    await expect(
      reader.read(
        { databaseSourceId: 'S/1', lsn: 0x20n, observedOnStandby: true, xmax: 0n },
        async () => 'unreachable',
      ),
    ).rejects.toMatchObject({ reason: 'replica_lag' });
    expect(clock).toBe(2);
    finish();
  });

  it('waits for owned connection termination before releasing the lease', async () => {
    const { db, order, workDone, finish, finishCancel } = createCancelableReaderDatabase();
    const reader = new ConsistentDatabaseReader(db, db, guard, admission(), options);
    const abort = new AbortController();
    const read = reader.read(undefined, () => workDone, { signal: abort.signal }).catch((e) => e);
    await new Promise((resolve) => setTimeout(resolve, 0));
    abort.abort();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['cancel:start']); // not released while the cancel may still land
    finishCancel();
    await read;
    expect(order).toEqual(['cancel:start', 'cancel:done', 'release']);
  });

  it('lets a fenced read wait for its slot longer than maxWaitMs: queueing is not lag', async () => {
    const { db, finish, workDone } = createCancelableReaderDatabase();
    let clock = 0;
    const lane = admission();
    const reader = new ConsistentDatabaseReader(db, db, guard, lane, options, {
      sleep: async () => undefined,
      now: () => clock,
    });
    const busy = reader.read(undefined, () => workDone); // holds the only replica slot
    const fence: RequiredReadVisibility = {
      databaseSourceId: 'S/1',
      lsn: 0x10n,
      observedOnStandby: true,
      xmax: 0n,
    };
    const queued = reader.read(fence, async () => 'painted');
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock = 5_000; // far past maxWaitMs (1,000) while queued behind the busy read
    finish();
    await busy;
    await expect(queued).resolves.toMatchObject({ value: 'painted' });
  });

  it('does not cancel once the statement finished', async () => {
    const { db, raw, finish, workDone } = createCancelableReaderDatabase();
    const reader = new ConsistentDatabaseReader(db, db, guard, admission(), options);
    const abort = new AbortController();
    finish();
    await workDone;
    await reader.read(undefined, () => workDone, { signal: abort.signal });
    abort.abort();
    expect(raw.mock.calls.some(([sql]) => String(sql).includes('pg_cancel_backend'))).toBe(false);
  });
});

// ---- C-P1-5 / O-P1-5: interest fences and the watcher index ---------------------------------------------------

describe('InterestRegistry fences and watcher index', () => {
  afterEach(() => vi.useRealTimers());

  const fence = (lsn: bigint): RequiredReadVisibility => ({
    databaseSourceId: 'L',
    lsn,
    observedOnStandby: false,
    xmax: 0n,
  });

  const createInterestFixture = (latest: RequiredReadVisibility | undefined) => {
    const calls: Array<{ view: EagleView; ids: string[]; fence: RequiredReadVisibility | undefined }> = [];
    const reads: EntityVersionReadResult[] = [];
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 0, maxPerConnection: { ROW: 100, CARD: 100, MAP: 100 } },
      {
        readEntityVersions: async (view, eagleIds, required) => {
          calls.push({ view, ids: eagleIds, fence: required });
          return (
            reads.shift() ?? {
              entityVersions: new Map(),
              databaseSourceId: 'L',
              lsn: 50n,
              snapshotVisibilityUpperBound: fence(60n),
            }
          );
        },
        latestRequiredReadVisibility: () => latest,
      },
      () => Date.now(),
    );
    return { registry, calls, reads };
  };

  it('reads new interest past the feed fence delivered before it was added', async () => {
    vi.useFakeTimers();
    const { registry, calls } = createInterestFixture(fence(40n));
    const socket = {};
    registry.connect(socket, () => undefined);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e1', view: 'ROW', token: 't' }], []);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0].fence).toEqual(fence(40n));
  });

  it('requires the upper bound of the last delivered sweep: an older snapshot is never delivered', async () => {
    vi.useFakeTimers();
    const { registry, calls, reads } = createInterestFixture(undefined);
    const socket = {};
    const pushed: unknown[] = [];
    registry.connect(socket, (changes) => pushed.push(changes));
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e1', view: 'ROW', token: null }], []);
    reads.push({
      entityVersions: new Map([['e1', 't1']]),
      databaseSourceId: 'L',
      lsn: 50n,
      snapshotVisibilityUpperBound: fence(60n),
    });
    await vi.advanceTimersByTimeAsync(0);
    // L0 55 is past the lower bound 50 but behind the upper bound 60: not delivered, retried past 60
    reads.push({
      entityVersions: new Map([['e1', 'old']]),
      databaseSourceId: 'L',
      lsn: 55n,
      snapshotVisibilityUpperBound: fence(56n),
    });
    registry.onEntityDataChanged(['e1']);
    await vi.advanceTimersByTimeAsync(10);
    expect(pushed).toEqual([[{ eagleId: 'e1', view: 'ROW', token: 't1' }]]);
    expect(calls[2].fence?.lsn).toBe(60n);
  });

  it('keeps a per-view watcher count across connections, removals and disconnects', async () => {
    vi.useFakeTimers();
    const { registry, calls } = createInterestFixture(undefined);
    const a = {};
    const b = {};
    registry.connect(a, () => undefined);
    registry.connect(b, () => undefined);
    registry.updateSubscribedEntityIds(a, [{ eagleId: 'e1', view: 'ROW' }], []);
    registry.updateSubscribedEntityIds(b, [{ eagleId: 'e1', view: 'ROW' }], []);
    await vi.advanceTimersByTimeAsync(0);
    calls.length = 0;
    registry.updateSubscribedEntityIds(a, [], [{ eagleId: 'e1', view: 'ROW' }]);
    registry.onEntityDataChanged(['e1']);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((c) => c.ids)).toEqual([['e1']]); // b still watches it
    registry.disconnect(b);
    registry.onEntityDataChanged(['e1']);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1); // nobody watches it now
  });
});

// ---- C-P1-2: feed batches of another lineage --------------------------------------------------------------------

describe('feed batches and the accepted lineage', () => {
  it('accepts a batch only when its fence is on the guard lineage', () => {
    expect(isAcceptedDatabaseSource({ databaseSourceId: 'S/2' }, 'S/2')).toBe(true);
    expect(isAcceptedDatabaseSource({ databaseSourceId: 'S/1' }, 'S/2')).toBe(false);
    expect(isAcceptedDatabaseSource({ databaseSourceId: 'S/1' }, undefined)).toBe(false);
  });
});
