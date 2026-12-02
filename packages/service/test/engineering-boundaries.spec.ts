import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VIEW_CHANGES_PER_EVENT } from '@herd/contract';
import { BatchingStream } from '../src/graphql/batching-stream';
import { DEFAULT_BATCHING_STREAM_LIMITS } from '../src/graphql/batching-stream-limits';
import {
  DatabaseReadAdmission,
  ReadAdmissionOverloadedError,
} from '../src/consistency/database-read-admission';
import { resolveSelectedItemsForRequest } from '../src/graphql/request-selected-items';
import { SelectedItemsStore } from '../src/registry/selected-items-store';
import { toBoardQuery, toOptionsQuery, validateSelection } from '../src/graphql/board-query-input';
import { subscribeOrRefuse } from '../src/api/graphql/graphql-errors';
import { SharedQuery } from '../src/registry/shared-query';
import type { SharedQueryDependencies } from '../src/registry/shared-query.types';
import { QueryDependencyIndex } from '../src/registry/board-registry';
import { SharedQueryRegistry } from '../src/registry/shared-query-registry';
import { selectionDependencyKeys, NO_PRESETS } from '../src/registry/selection-keys';
import type { Selection } from '@herd/contract';
import { ClientUpdateQueue } from '../src/graphql/client-update-queue';

afterEach(() => vi.useRealTimers());

describe('shared query failure isolation', () => {
  it('attempts every registry entry cleanup when selection ownership release fails', () => {
    class FailingReleaseStore extends SelectedItemsStore {
      releases = 0;
      override release(holder: object, selection?: Selection): void {
        this.releases += 1;
        super.release(holder, selection);
        throw new Error('selection release callback failed');
      }
    }
    const store = new FailingReleaseStore(4096);
    const firstHolder = {},
      secondHolder = {};
    const first = store.hold(firstHolder, { eagleIds: ['1'] });
    const second = store.hold(secondHolder, { eagleIds: ['2'] });
    const policy = { minRefreshMs: 0, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 1, idleTtlMs: 100 };
    const registry = new SharedQueryRegistry(
      { latestRequiredReadVisibility: () => undefined },
      { maxEntries: 10, board: policy, count: policy, options: policy },
      { board: vi.fn(), options: vi.fn(), count: vi.fn(), onError: vi.fn() },
      store,
    );
    for (const selection of [first.selection, second.selection])
      registry.openCount({ query: { herdEnvironment: 'LOCAL', selection, filters: {} } }, () => undefined);
    expect(() => registry.stop()).toThrow('Shared query registry cleanup failed');
    expect(registry.stats().entries).toBe(0);
    expect(registry.stats().byKind.count.entries).toBe(0);
    expect(store.releases).toBe(2);
    expect(store.stats().holders).toBe(2);
    expect(() => store.release(firstHolder, first.selection)).toThrow('selection release callback failed');
    expect(() => store.release(secondHolder, second.selection)).toThrow('selection release callback failed');
    expect(store.stats().holders).toBe(0);
  });

  it('keeps nested empty finder defaults immutable and adds wildcard tags only for nonempty selections', () => {
    expect(Object.isFrozen(NO_PRESETS)).toBe(true);
    expect(Object.values(NO_PRESETS).every(Object.isFrozen)).toBe(true);
    expect(selectionDependencyKeys({ presetIds: [] })).toEqual([]);
    expect(selectionDependencyKeys({ presetIds: ['0'] })).toEqual(['preset:0', 'preset:*']);
  });
  const createEntry = (overrides: Partial<SharedQueryDependencies<number>>) =>
    new SharedQuery<number>(
      'failure-isolation',
      [],
      { minRefreshMs: 0, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 1, idleTtlMs: 100 },
      {
        registry: new QueryDependencyIndex(),
        identity: String,
        latestRequiredReadVisibility: () => undefined,
        onClosed: () => undefined,
        evaluate: async () => ({ value: 1, databaseSourceId: 'L', lsn: 1n, keys: [] }),
        ...overrides,
      },
    );

  it('retains retry and FAILED state when its diagnostic sink throws', async () => {
    vi.useFakeTimers();
    const failure = new Error('source failure');
    const entry = createEntry({
      evaluate: async () => {
        throw failure;
      },
      onError: () => {
        throw new Error('sink failed');
      },
    });
    const listener = vi.fn();
    entry.subscribe(listener);
    await vi.advanceTimersByTimeAsync(0);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ kind: 'status', state: 'FAILED' }));
    expect(entry.diagnosticFailures).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    entry.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('delivers to healthy listeners when another listener and diagnostics both throw', async () => {
    vi.useFakeTimers();
    const entry = createEntry({
      onError: () => {
        throw new Error('sink failed');
      },
    });
    entry.subscribe((update) => {
      if (update.kind === 'value') throw new Error('listener failed');
    });
    const healthy = vi.fn();
    entry.subscribe(healthy);
    await vi.advanceTimersByTimeAsync(0);
    expect(healthy).toHaveBeenCalledWith(expect.objectContaining({ kind: 'value', value: 1 }));
    expect(entry.diagnosticFailures).toBe(1);
    entry.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles source-health callback failures inside the owned evaluation promise', async () => {
    vi.useFakeTimers();
    const failure = new Error('health reader failed');
    const report = vi.fn();
    const entry = createEntry({
      isChangeTrackingAvailable: () => {
        throw failure;
      },
      onError: report,
    });
    const listener = vi.fn();
    entry.subscribe(listener);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledWith(failure);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ state: 'FAILED' }));
    expect(entry.refreshes).toBe(0);
    entry.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([undefined, null, 0, false, ''])(
    'preserves a rejected %j as the original pending-request failure',
    async (failure) => {
      vi.useFakeTimers();
      const entry = createEntry({
        evaluate: async () => {
          throw failure;
        },
      });
      entry.subscribe(() => undefined);
      const result = entry.nextValue().then(
        () => ({ unexpected: true }),
        (error) => ({ error }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(await result).toEqual({ error: failure });
      entry.close();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});

describe('conflating stream failure cleanup', () => {
  it('attempts every retained release and owner cleanup when one release throws', async () => {
    const released: string[] = [];
    const releaseError = new Error('release failed');
    const close = vi.fn();
    const stream = new ClientUpdateQueue<string>(
      (value) => value,
      close,
      (value) => () => {
        released.push(value);
        if (value === 'first') throw releaseError;
      },
    );
    stream.queueLatestEvent('first');
    stream.queueLatestEvent('second');
    await expect(stream.return()).rejects.toBeInstanceOf(AggregateError);
    expect(released).toEqual(['first', 'second']);
    expect(close).toHaveBeenCalledTimes(1);
    await expect(stream.next()).resolves.toEqual({ done: true, value: undefined });
    await stream.return();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('resolves a pending read when retention fails', async () => {
    const failure = new Error('retention failed');
    const close = vi.fn();
    const stream = new ClientUpdateQueue<string>(
      (value) => value,
      close,
      () => {
        throw failure;
      },
    );
    const pending = stream.next();
    expect(() => stream.queueLatestEvent('first')).toThrow(failure);
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('releases both old and new values after a replacement-release failure', () => {
    const released: string[] = [];
    const failure = new Error('old value release failed');
    const stream = new ClientUpdateQueue<string>(
      () => 'snapshot',
      vi.fn(),
      (value) => () => {
        released.push(value);
        if (value === 'old') throw failure;
      },
    );
    stream.queueLatestEvent('old');
    expect(() => stream.queueLatestEvent('new')).toThrow(failure);
    expect(released).toEqual(['old', 'new']);
  });

  it('rejects failed handoff cleanup and releases the remaining queue once', async () => {
    const released: string[] = [];
    const failure = new Error('handoff release failed');
    const close = vi.fn();
    const stream = new ClientUpdateQueue<string>(
      (value) => value,
      close,
      (value) => () => {
        released.push(value);
        if (value === 'first') throw failure;
      },
    );
    stream.queueLatestEvent('first');
    stream.queueLatestEvent('second');
    await stream.next();
    await expect(stream.next()).rejects.toBe(failure);
    expect(released).toEqual(['first', 'second']);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each(['batching', 'conflating'] as const)(
    'preserves iterator and cleanup errors in %s streams',
    async (kind) => {
      const sourceError = new Error('iteration failed');
      const cleanupError = new Error('cleanup failed');
      const close = () => {
        throw cleanupError;
      };
      const stream =
        kind === 'batching' ? new BatchingStream(String, close) : new ClientUpdateQueue(String, close);
      try {
        await stream.throw(sourceError);
        expect.fail('iterator should fail');
      } catch (error) {
        expect(error).toBeInstanceOf(AggregateError);
        if (error instanceof AggregateError) {
          const failures = error.errors.flatMap((failure) =>
            failure instanceof AggregateError ? failure.errors : [failure],
          );
          expect(failures).toEqual(expect.arrayContaining([sourceError, cleanupError]));
        }
      }
    },
  );
});

describe('detail change stream limits and read ownership', () => {
  it('releases pending readers and interest when serialization fails', async () => {
    const close = vi.fn();
    const stream = new BatchingStream<unknown>(() => 'key', close);
    const pending = stream.next();
    expect(() => stream.queueChangedItems([1n])).toThrow();
    await expect(pending).resolves.toEqual({ value: undefined, done: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves both processing and cleanup failures', () => {
    const cleanupError = new Error('cleanup failed');
    const stream = new BatchingStream<unknown>(
      () => 'key',
      () => {
        throw cleanupError;
      },
    );
    try {
      stream.queueChangedItems([1n]);
      expect.fail('serialization should fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (error instanceof AggregateError) {
        expect(error.errors[0]).toBeInstanceOf(TypeError);
        expect(error.errors[1]).toBe(cleanupError);
      }
    }
  });

  it('keeps the first pending read when a concurrent read is refused', async () => {
    const close = vi.fn();
    const stream = new BatchingStream<string>((value) => value, close);
    const first = stream.next();
    await expect(stream.next()).rejects.toThrow('concurrent iterator reads');
    stream.queueChangedItems(['eagle-1']);
    await expect(first).resolves.toEqual({ value: ['eagle-1'], done: false });
    await stream.return();
    await stream.return();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('snapshots caller configuration and shares frozen defaults', () => {
    expect(Object.isFrozen(DEFAULT_BATCHING_STREAM_LIMITS)).toBe(true);
    expect(DEFAULT_BATCHING_STREAM_LIMITS.maxKeys).toBe(MAX_VIEW_CHANGES_PER_EVENT);
    const limits = { maxKeys: 1, maxBytes: 1024 };
    const stream = new BatchingStream<string>((value) => value, vi.fn(), limits);
    limits.maxKeys = 100;
    stream.queueChangedItems(['first']);
    expect(() => stream.queueChangedItems(['second'])).toThrow('capacity exceeded');
  });

  it.each([NaN, Infinity, -1, 0.5, null, false, '', undefined, MAX_VIEW_CHANGES_PER_EVENT + 1])(
    'rejects an invalid distinct-key limit %j',
    (maxKeys) => {
      expect(() =>
        Reflect.construct(BatchingStream, [String, vi.fn(), { maxKeys, maxBytes: 1024 }]),
      ).toThrow();
    },
  );

  it.each([NaN, Infinity, -1, 0.5, null, false, '', undefined])(
    'rejects an invalid byte limit %j',
    (maxBytes) => {
      expect(() => Reflect.construct(BatchingStream, [String, vi.fn(), { maxKeys: 1, maxBytes }])).toThrow();
    },
  );

  it('preserves zero as disabled buffering and treats an empty push as no work', async () => {
    const close = vi.fn();
    const stream = new BatchingStream<string>((value) => value, close, { maxKeys: 0, maxBytes: 0 });
    const pending = stream.next();
    stream.queueChangedItems([]);
    expect(close).not.toHaveBeenCalled();
    expect(() => stream.queueChangedItems(['first'])).toThrow('capacity exceeded');
    await expect(pending).resolves.toEqual({ value: undefined, done: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('accepts an exact byte allowance and replaces a key without charging a second entry', async () => {
    const value = { id: 'eagle', token: '' };
    const maxBytes = Buffer.byteLength(JSON.stringify(value), 'utf8') + 32;
    const stream = new BatchingStream<typeof value>((change) => change.id, vi.fn(), { maxKeys: 1, maxBytes });
    stream.queueChangedItems([value]);
    stream.queueChangedItems([value]);
    await expect(stream.next()).resolves.toEqual({ value: [value], done: false });
    await stream.return();
  });
});

describe('evaluation policy ownership', () => {
  it('keeps zero queue capacity when caller configuration is subsequently mutated', async () => {
    const policy = { maxQueued: 0, maxQueueWaitMs: 100 };
    const lane = new DatabaseReadAdmission(1, policy);
    let finish: () => void = () => undefined;
    const active = lane.run(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    policy.maxQueued = 10;
    await expect(lane.run(async () => undefined)).rejects.toBeInstanceOf(ReadAdmissionOverloadedError);
    finish();
    await active;
    expect(lane.running).toBe(0);
  });

  it('always times out a queued task when its optional deadline was omitted', async () => {
    vi.useFakeTimers();
    const lane = new DatabaseReadAdmission(1, { maxQueued: 1, maxQueueWaitMs: 10 });
    let finish: () => void = () => undefined;
    const active = lane.run(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const queued = lane.run(async () => undefined);
    const rejected = expect(queued).rejects.toMatchObject({ exitReason: 'deadline' });
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    finish();
    await active;
    expect(lane.queued).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('evaluation queue policy ownership', () => {
  it('snapshots a zero queue allowance instead of retaining a mutable caller policy', async () => {
    const policy = { maxQueued: 0, maxQueueWaitMs: 100 };
    const lane = new DatabaseReadAdmission(1, policy);
    let finish!: () => void;
    const active = lane.run(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    policy.maxQueued = 100;
    await expect(lane.run(async () => undefined)).rejects.toBeInstanceOf(ReadAdmissionOverloadedError);
    finish();
    await active;
    expect(lane.running).toBe(0);
  });

  it('releases all admission deadline timers after queued work starts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const lane = new DatabaseReadAdmission(1);
    let finish!: () => void;
    const active = lane.run(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const queued = lane.run(async () => undefined);
    expect(lane.queued).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(lane.queued).toBe(1);
    finish();
    await Promise.all([active, queued]);
    expect(lane.queued).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('operation selection lease', () => {
  it('accounts for the character storage of schema-valid Unicode identifiers and routing tags', () => {
    const identifiers = Array.from(
      { length: 100 },
      (_, index) => String.fromCodePoint(0x4e00).repeat(58) + String(index).padStart(6, '0'),
    );
    const selection = validateSelection({ presetIds: identifiers });
    const characterBytes = [...identifiers, ...selectionDependencyKeys(selection)].reduce(
      (total, value) => total + Buffer.byteLength(value, 'utf16le'),
      0,
    );
    const allowance = 20 * 1024;
    expect(characterBytes).toBeGreaterThan(allowance);
    expect(() => new SelectedItemsStore(allowance).hold({}, selection)).toThrow('budget');
    const admitted = new SelectedItemsStore(64 * 1024);
    const holder = {};
    const shared = admitted.hold(holder, selection);
    expect(admitted.stats().bytes).toBeGreaterThanOrEqual(characterBytes);
    admitted.release(holder, shared.selection);
    expect(admitted.stats().bytes).toBe(0);
  });

  it('retains subscription and cleanup failures without classifying message text', () => {
    const admissionError = new Error('admission failed');
    const cleanupError = new Error('cleanup failed');
    try {
      subscribeOrRefuse(
        () => {
          throw admissionError;
        },
        () => {
          throw cleanupError;
        },
      );
      expect.fail('admission should fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      if (error instanceof AggregateError) expect(error.errors).toEqual([admissionError, cleanupError]);
    }
  });

  it('preserves zero campaign identity and false/empty scalar filters through validated input', () => {
    const result = toBoardQuery({
      herdEnvironment: 'LOCAL',
      selection: { campaignId: 0 },
      filters: { policy: false, remark: '' },
      groupBy: [],
      limit: null,
      sort: null,
    });
    expect(result.selection).toEqual({ campaignId: 0 });
    expect(result.query.filters).toEqual({ policy: false, remark: '' });
    expect(result.query.limit).toBe(10000);
    expect(toOptionsQuery({ herdEnvironment: 'LOCAL', selectionHandle: '0' }).selectionHandle).toBe('0');
  });

  it.each([NaN, Infinity, -1, 0.5])('rejects an invalid selection retention limit %j', (limit) => {
    expect(() => new SelectedItemsStore(limit)).toThrow('nonnegative safe integer');
  });

  it.each(['maxHandles'] as const)('validates the %s socket limit', (field) => {
    for (const value of [NaN, Infinity, -1, 0.5])
      expect(() => new SelectedItemsStore(1024, { [field]: value })).toThrow('nonnegative safe integer');
  });

  it('keeps zero as a disabled retention or handle allowance', () => {
    expect(() => new SelectedItemsStore(0).hold({}, {})).toThrow('budget');
    expect(() => new SelectedItemsStore(1024, { maxHandles: 0 }).define({}, {})).toThrow(
      'at most 0 selections',
    );
  });

  it('freezes shared arrays while preserving scalar campaign identity and empty selection release', () => {
    const store = new SelectedItemsStore(1024);
    const holder = {};
    const shared = store.hold(holder, { eagleIds: ['1'], campaignId: 0 });
    expect(Object.isFrozen(shared.selection)).toBe(true);
    expect(Object.isFrozen(shared.selection.eagleIds)).toBe(true);
    expect(shared.selection.campaignId).toBe(0);
    store.release(holder, shared.selection);
    expect(store.stats()).toEqual({ selections: 0, holders: 0, bytes: 0 });
  });

  it.each([undefined, null])('accepts an empty inline selection with an absent handle %j', (handle) => {
    const store = new SelectedItemsStore(1024);
    const lease = resolveSelectedItemsForRequest(store, {}, {}, {}, handle);
    expect(lease.selection).toEqual({});
    lease.release();
    lease.release();
    expect(store.stats().holders).toBe(0);
  });

  it.each([undefined, null])('refuses two absent selection inputs when handle is %j', (handle) => {
    expect(() =>
      resolveSelectedItemsForRequest(new SelectedItemsStore(1024), {}, {}, undefined, handle),
    ).toThrow('exactly one');
  });

  it('refuses both inputs without acquiring a holder', () => {
    const store = new SelectedItemsStore(1024);
    expect(() => resolveSelectedItemsForRequest(store, {}, {}, {}, 'handle')).toThrow('exactly one');
    expect(store.stats().holders).toBe(0);
  });
});
