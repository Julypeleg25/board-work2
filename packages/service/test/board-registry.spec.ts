import { CHANGE_KIND, type ChangeKind, type ChangeImpacts } from '../src/change-journal/change-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type BoardQuery, type BoardResult, BoardState } from '@herd/contract';
import {
  ChangeJournalReader,
  transactionIdsInSnapshot,
  snapshotXmax,
} from '../src/change-journal/change-journal-reader';
import type { RequiredReadVisibility } from '../src/consistency/read-visibility.types';
import {
  QueryDependencyIndex,
  boardRows,
  ChangeBatch,
  IndexedQuerySubscriber,
  viewChangedEagleIds,
} from '../src/registry/board-registry';
import { getSelectionDependencyKeys } from '../src/registry/selection-keys.utils';
import { ALL_ROWS_SELECTION_KEY } from '../src/registry/selection-keys.constants';
import {
  NO_PENDING_BOARD_UPDATES,
  pendingBoardUpdatesAffectSelection,
  type PendingBoardUpdates,
} from '../src/stored-board-data/pending-board-updates';
import {
  SelectedItemsLimitError,
  SelectedItemsStore,
  UnknownSelectedItemsError,
} from '../src/registry/selected-items-store';
import { EntryRead, EntryUpdate, SharedQuery, SharedQueryOptions } from '../src/registry/shared-query';
import {
  RegistryEvaluators,
  SharedQueryRegistry,
  SharedQueryCapacityError,
} from '../src/registry/shared-query-registry';

const fence = (lsn: bigint, databaseSourceId = 'L1'): RequiredReadVisibility => ({
  databaseSourceId,
  lsn,
  observedOnStandby: false,
  xmax: 0n,
});
const batch = (keys: string[][], lsn: bigint, kind: ChangeKind = CHANGE_KIND.EAGLE): ChangeBatch => ({
  tickId: 1,
  at: 0,
  rows: keys.map((k, index) => ({
    seq: BigInt(index + 1),
    kind,
    eagleId: String(index),
    op: 'update' as const,
    keys: k,
    impact: ['board-results', 'item-views'],
  })),
  requiredReadVisibility: fence(lsn),
});

afterEach(() => {
  vi.useRealTimers();
});

describe('selection keys', () => {
  it('tags every selected id with its family, presets included, and expanded presets as foxes, owls and boars', () => {
    expect(
      getSelectionDependencyKeys(
        { foxIds: ['1'], wolfIds: ['7'], presetIds: ['p1'] },
        { foxIds: ['2'], owlIds: ['4'], boarIds: [] },
      ).sort(),
    ).toEqual(['fox:1', 'fox:2', 'owl:4', 'preset:*', 'preset:p1', 'wolf:7']);
  });

  it('does not register no-selection boards under every source change', () => {
    expect(getSelectionDependencyKeys({})).toEqual([]);
    expect(getSelectionDependencyKeys({ campaignId: 0 })).toEqual([]);
    const notify = vi.fn();
    const registry = new QueryDependencyIndex();
    registry.register({ keys: getSelectionDependencyKeys({}), notify });
    registry.dispatch(batch([['fox:1']], 1n));
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('pending board update selection matching', () => {
  it.each([
    { pendingUpdates: NO_PENDING_BOARD_UPDATES, selectionKeys: ['fox:1'], affected: false },
    { pendingUpdates: NO_PENDING_BOARD_UPDATES, selectionKeys: [ALL_ROWS_SELECTION_KEY], affected: false },
    { pendingUpdates: { pending: true, unknown: true, keys: [] }, selectionKeys: ['fox:1'], affected: true },
    { pendingUpdates: { pending: true, unknown: true, keys: [] }, selectionKeys: [], affected: true },
    {
      pendingUpdates: { pending: true, unknown: false, keys: [] },
      selectionKeys: [ALL_ROWS_SELECTION_KEY],
      affected: true,
    },
    {
      pendingUpdates: { pending: true, unknown: false, keys: ['fox:1'] },
      selectionKeys: ['fox:1'],
      affected: true,
    },
    {
      pendingUpdates: { pending: true, unknown: false, keys: ['fox:1'] },
      selectionKeys: ['fox:10'],
      affected: false,
    },
    {
      pendingUpdates: { pending: true, unknown: false, keys: ['fox:1'] },
      selectionKeys: [],
      affected: false,
    },
    {
      pendingUpdates: { pending: true, unknown: false, keys: [] },
      selectionKeys: ['fox:1'],
      affected: false,
    },
    {
      pendingUpdates: { pending: true, unknown: false, keys: ['fox:1', 'owl:2'] },
      selectionKeys: ['wolf:3', 'owl:2'],
      affected: true,
    },
  ])(
    'matches the exact scope and selection $pendingUpdates / $selectionKeys',
    ({ pendingUpdates, selectionKeys, affected }) => {
      expect(pendingBoardUpdatesAffectSelection(pendingUpdates, selectionKeys)).toBe(affected);
    },
  );

  it('reuses a scope snapshot across different queries and distinguishes later snapshots', () => {
    const pendingUpdates: PendingBoardUpdates = { pending: true, unknown: false, keys: ['fox:1', 'owl:2'] };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(pendingBoardUpdatesAffectSelection(pendingUpdates, ['owl:2'])).toBe(true);
      expect(pendingBoardUpdatesAffectSelection(pendingUpdates, ['fox:2'])).toBe(false);
    }
    const laterUpdates: PendingBoardUpdates = { pending: true, unknown: false, keys: ['fox:2'] };
    expect(pendingBoardUpdatesAffectSelection(laterUpdates, ['owl:2'])).toBe(false);
    expect(pendingBoardUpdatesAffectSelection(laterUpdates, ['fox:2'])).toBe(true);
  });
});

describe('BoardRegistry', () => {
  it('routes source-option changes only to option consumers, not board or count computations', () => {
    const registry = new QueryDependencyIndex();
    const board = { keys: ['wolf:999'], interests: ['board-results'], notify: vi.fn() };
    const options = { keys: ['wolf:999'], interests: ['board-results', 'filter-options'], notify: vi.fn() };
    registry.register(board);
    registry.register(options);
    const change = batch([['wolf:999']], 1n, CHANGE_KIND.FILTER_OPTIONS);
    registry.dispatch({
      ...change,
      rows: change.rows.map((row) => ({ ...row, impact: ['filter-options'] })),
    });
    expect(board.notify).not.toHaveBeenCalled();
    expect(options.notify).toHaveBeenCalledTimes(1);
  });
  const subscriber = (keys: string[]): IndexedQuerySubscriber & { hits: number[] } => {
    const s = {
      keys,
      hits: [] as number[],
      notify: (_batch: ChangeBatch, hits: number) => s.hits.push(hits),
    };
    return s;
  };

  it('finds exactly the subscribers whose tags a batch touches, counting the rows that hit each', () => {
    const registry = new QueryDependencyIndex();
    const a = subscriber(['fox:1', 'fox:2']);
    const b = subscriber(['wolf:7']);
    const c = subscriber(['boar:9']);
    for (const s of [a, b, c]) registry.register(s);
    const hits = registry.affected(batch([['fox:1', 'wolf:7'], ['fox:2'], ['owl:3']], 10n));
    expect(hits.get(a)).toBe(2);
    expect(hits.get(b)).toBe(1);
    expect(hits.has(c)).toBe(false);
    expect(registry.stats()).toEqual({ subscribers: 3, keys: 4 });
  });

  it('wakes a wildcard subscriber on every row and forgets a subscriber on unregister', () => {
    const registry = new QueryDependencyIndex();
    const all = subscriber([ALL_ROWS_SELECTION_KEY]);
    const some = subscriber(['fox:1']);
    registry.register(all);
    registry.register(some);
    expect(registry.dispatch(batch([['owl:3'], ['owl:4']], 10n))).toBe(1);
    expect(all.hits).toEqual([2]);
    registry.unregister(some);
    registry.unregister(all);
    expect(registry.stats()).toEqual({ subscribers: 0, keys: 0 });
  });

  it('includes all-rows subscribers in indexed pending-scope matching', () => {
    const registry = new QueryDependencyIndex();
    const matching = subscriber(['fox:1']);
    const unrelated = subscriber(['fox:2']);
    const allRows = subscriber([ALL_ROWS_SELECTION_KEY]);
    const empty = subscriber([]);
    for (const entry of [matching, unrelated, allRows, empty]) {
      registry.register(entry);
    }
    expect(registry.matching(['fox:1'])).toEqual(new Set([matching, allRows]));
    expect(registry.matching([])).toEqual(new Set([allRows]));
  });

  it('re-keys a subscriber whose presets were re-expanded', () => {
    const registry = new QueryDependencyIndex();
    const s = subscriber(['preset:p1', 'fox:1']);
    registry.register(s);
    registry.rekey(s, ['preset:p1', 'fox:2']);
    expect(registry.affected(batch([['fox:1']], 1n)).size).toBe(0);
    expect(registry.affected(batch([['fox:2']], 1n)).size).toBe(1);
  });

  it('keeps delivering when one subscriber throws', () => {
    const registry = new QueryDependencyIndex();
    const bad: IndexedQuerySubscriber = {
      keys: ['fox:1'],
      notify: () => {
        throw new Error('boom');
      },
    };
    const good = subscriber(['fox:1']);
    registry.register(bad);
    registry.register(good);
    const errors: unknown[] = [];
    expect(() => registry.dispatch(batch([['fox:1']], 1n), (error) => errors.push(error))).toThrow(
      AggregateError,
    );
    expect(good.hits).toEqual([1]);
    expect(errors).toHaveLength(1);
  });
});

describe('change impact routing', () => {
  const row = (eagleId: string, impact: ChangeImpacts, kind: ChangeKind = CHANGE_KIND.EAGLE) => ({
    seq: 1n,
    kind,
    eagleId,
    op: 'update' as const,
    keys: ['fox:1'],
    impact,
  });
  const batchOf = (...rows: ReturnType<typeof row>[]): ChangeBatch => ({
    tickId: 1,
    at: 0,
    rows,
    requiredReadVisibility: fence(1n),
  });

  it('sends only BOARD rows to the boards, and only VIEW rows of eagles to the item views', () => {
    const batch = batchOf(
      row('10', ['board-results', 'item-views']),
      row('11', ['item-views']),
      row('12', ['board-results']),
      row('p', ['board-results', 'item-views'], 'preset'),
    );
    expect(boardRows(batch).rows.map((r) => r.eagleId)).toEqual(['10', '12', 'p']);
    expect(viewChangedEagleIds(batch)).toEqual({ anyView: ['10'], viewOnly: ['11'] });
  });

  it('keeps an eagle with both a BOARD+VIEW and a VIEW-only row in anyView only', () => {
    expect(
      viewChangedEagleIds(batchOf(row('10', ['item-views']), row('10', ['board-results', 'item-views']))),
    ).toEqual({
      anyView: ['10'],
      viewOnly: [],
    });
  });

  it('keeps the batch object when every row is a BOARD row', () => {
    const batch = batchOf(row('10', ['board-results', 'item-views']));
    expect(boardRows(batch)).toBe(batch);
  });
});

describe('change feed snapshot parsing', () => {
  it('reads the in-progress transactions and xmax of a pg_snapshot', () => {
    expect([...transactionIdsInSnapshot('100:110:101,105')]).toEqual(['101', '105']);
    expect([...transactionIdsInSnapshot('100:100:')]).toEqual([]);
    expect(snapshotXmax('100:110:101')).toBe(110n);
  });
});

// ---- SharedQuery ---------------------------------------------------------------------------------------------

const result = (ids: string[]): BoardResult => ({
  total: ids.length,
  limit: 10,
  truncated: false,
  eagleIds: ids,
  rootGroupIds: [],
  groups: {},
});
const read = (ids: string[], lsn: bigint, keys = ['fox:1'], lineage = 'L1'): EntryRead<BoardResult> => ({
  value: result(ids),
  databaseSourceId: lineage,
  lsn,
  keys,
});
const OPTIONS: SharedQueryOptions = {
  minRefreshMs: 1000,
  retryBaseMs: 100,
  retryMaxMs: 1000,
  maxFailures: 2,
  idleTtlMs: 5000,
};

function harness(reads: Array<EntryRead<BoardResult> | Error>, options: SharedQueryOptions = OPTIONS) {
  vi.useFakeTimers();
  const registry = new QueryDependencyIndex();
  const signals: AbortSignal[] = [];
  let latest: RequiredReadVisibility | undefined;
  const closed: string[] = [];
  const onError = vi.fn();
  const evaluate = vi.fn(async (_fence: RequiredReadVisibility | undefined, signal: AbortSignal) => {
    signals.push(signal);
    const next = reads.shift();
    if (!next) throw new Error('no read scripted');
    if (next instanceof Error) throw next;
    return next;
  });
  const entry = new SharedQuery<BoardResult>('board:k', ['fox:1'], options, {
    onError,
    evaluate,
    identity: (value) => JSON.stringify(value),
    registry,
    latestRequiredReadVisibility: () => latest,
    onClosed: (e) => closed.push(e.key),
    now: Date.now,
  });
  const subscriber = () => {
    const updates: EntryUpdate<BoardResult>[] = [];
    const release = entry.subscribe((update) => updates.push(update));
    return { updates, release };
  };
  return {
    entry,
    registry,
    evaluate,
    signals,
    onError,
    closed,
    subscriber,
    setLatest: (f: RequiredReadVisibility) => (latest = f),
  };
}

const values = (updates: EntryUpdate<BoardResult>[]) =>
  updates.filter((u): u is Extract<EntryUpdate<BoardResult>, { kind: 'value' }> => u.kind === 'value');

describe('SharedQuery', () => {
  it('reports the original failure while keeping private database details out of subscriber status', async () => {
    const cause = new Error('private database connection');
    const failure = new Error('private SQL statement', { cause });
    const shared = harness([failure]);
    const subscription = shared.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    expect(shared.onError).toHaveBeenCalledWith(failure);
    expect(shared.onError.mock.calls[0][0].cause).toBe(cause);
    expect(subscription.updates.at(-1)).toMatchObject({ kind: 'status', reason: 'query_failed' });
    expect(JSON.stringify(subscription.updates)).not.toContain('private');
    shared.entry.close();
  });
  it('paints once, registers its tags, and emits a new revision only when the content changed', async () => {
    const h = harness([read(['1'], 10n), read(['1'], 20n), read(['1', '2'], 30n)]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.registry.stats().subscribers).toBe(1);
    expect(a.updates.map((u) => u.kind)).toEqual(['status', 'value']);
    expect(a.updates[1]).toMatchObject({ kind: 'value', revision: 1 });

    h.entry.notify(batch([['fox:1']], 15n));
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.evaluate).toHaveBeenCalledTimes(2);
    expect(values(a.updates)).toHaveLength(1); // same content: only freshness status changes
    expect(a.updates.at(-1)).toEqual({ kind: 'status', state: BoardState.READY });

    h.entry.notify(batch([['fox:1']], 25n));
    await vi.advanceTimersByTimeAsync(1000);
    expect(values(a.updates).at(-1)).toMatchObject({ kind: 'value', revision: 2 });
    a.release();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.registry.stats().subscribers).toBe(0);
    expect(h.closed).toEqual(['board:k']);
  });

  it('serves every subscriber of the same query from one evaluation; a late subscriber gets the value at once', async () => {
    const h = harness([read(['1'], 10n), read(['1', '2'], 30n)]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    const b = h.subscriber();
    expect(values(b.updates)).toHaveLength(1);
    expect(values(b.updates)[0]).toMatchObject({ revision: 1 });
    h.entry.notify(batch([['fox:1']], 20n));
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.evaluate).toHaveBeenCalledTimes(2);
    expect(values(a.updates).map((u) => u.revision)).toEqual([1, 2]);
    expect(values(b.updates).map((u) => u.revision)).toEqual([1, 2]);
  });

  it('coalesces batches that arrive while a refresh runs into one trailing refresh, passing the newest fence', async () => {
    const h = harness([read(['1'], 10n), read(['1'], 40n)]);
    h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    h.entry.notify(batch([['fox:1']], 20n));
    h.entry.notify(batch([['fox:1']], 30n));
    h.entry.notify(batch([['fox:1']], 35n));
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.evaluate).toHaveBeenCalledTimes(2);
    expect(h.evaluate.mock.calls[1][0]).toMatchObject({ lsn: 35n });
    expect(h.entry.coalesced).toBe(2);
  });

  it('keeps the last value and reports STALE on a failed refresh, then recovers', async () => {
    const h = harness([
      read(['1'], 10n),
      Object.assign(new Error('replica lag'), { reason: 'replica_lag' }),
      read(['1'], 30n),
    ]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    h.entry.notify(batch([['fox:1']], 20n));
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.updates.at(-1)).toEqual({ kind: 'status', state: BoardState.STALE, reason: 'replica_lag' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.updates.at(-1)).toEqual({ kind: 'status', state: BoardState.READY });
  });

  it('reports FAILED after repeated failures of the first paint, and tells a late subscriber so', async () => {
    const h = harness([new Error('down'), new Error('still down')]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    expect(a.updates.at(-1)).toMatchObject({
      kind: 'status',
      state: BoardState.LOADING,
      reason: 'query_failed',
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(a.updates.at(-1)).toMatchObject({
      kind: 'status',
      state: BoardState.FAILED,
      reason: 'query_failed',
    });
    const b = h.subscriber();
    expect(b.updates).toEqual([{ kind: 'status', state: BoardState.FAILED, reason: 'query_failed' }]);
  });

  it('never publishes a read from behind the published position, and asks for it again', async () => {
    const h = harness([read(['1'], 50n), read(['9'], 40n), read(['1', '2'], 60n)]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    h.entry.notify(batch([['fox:1']], 55n));
    await vi.advanceTimersByTimeAsync(1000);
    expect(values(a.updates)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.evaluate).toHaveBeenCalledTimes(3);
    expect(h.evaluate.mock.calls[2][0]).toMatchObject({ lsn: 55n });
    expect(values(a.updates).at(-1)?.value.eagleIds).toEqual(['1', '2']);
  });

  it('does not abort the shared read when one of two subscribers leaves; aborts it when the entry closes', async () => {
    const h = harness([read(['1'], 10n)], { ...OPTIONS, idleTtlMs: 100 });
    const a = h.subscriber();
    const b = h.subscriber();
    a.release();
    expect(h.signals[0].aborted).toBe(false);
    b.release();
    expect(h.signals[0].aborted).toBe(true); // no subscriber owns queued/running work any more
    await vi.advanceTimersByTimeAsync(100);
    expect(h.signals[0].aborted).toBe(true);
    expect(h.closed).toEqual(['board:k']);
  });

  it('keeps an idle entry for its TTL and serves a returning subscriber from it, refreshing what changed meanwhile', async () => {
    const h = harness([read(['1'], 10n), read(['1', '2'], 30n)]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    a.release();
    h.entry.notify(batch([['fox:1']], 20n)); // no subscriber: nothing runs
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.evaluate).toHaveBeenCalledTimes(1);
    const b = h.subscriber();
    expect(values(b.updates)[0].value.eagleIds).toEqual(['1']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.evaluate).toHaveBeenCalledTimes(2);
    expect(values(b.updates).at(-1)?.value.eagleIds).toEqual(['1', '2']);
  });

  it('rotates the epoch on a lineage reset, discards the in-flight read and republishes under the new epoch', async () => {
    let resolveFirst: (value: EntryRead<BoardResult>) => void = () => undefined;
    const h = harness([read(['1'], 10n), read(['1'], 5n, ['fox:1'], 'L2')]);
    const a = h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    const firstEpoch = values(a.updates)[0].epoch;
    h.evaluate.mockImplementationOnce(
      (_fence, signal) =>
        new Promise<EntryRead<BoardResult>>((resolve) => {
          h.signals.push(signal);
          resolveFirst = resolve;
        }),
    );
    h.entry.notify(batch([['fox:1']], 20n));
    await vi.advanceTimersByTimeAsync(1000); // a refresh is in flight
    h.entry.resetQueryResultsAndTrackedChanges();
    expect(h.signals.at(-1)?.aborted).toBe(true);
    expect(a.updates.at(-1)).toEqual({ kind: 'status', state: BoardState.STALE, reason: 'source_reset' });
    resolveFirst(read(['old'], 25n));
    await vi.advanceTimersByTimeAsync(0);
    const after = values(a.updates).at(-1);
    expect(after?.epoch).not.toBe(firstEpoch);
    expect(after?.revision).toBe(1);
    expect(after?.value.eagleIds).toEqual(['1']);
  });

  it('re-indexes when a preset expands to new tags and refreshes once at the newest fence', async () => {
    const h = harness([
      read(['1'], 10n, ['preset:p', 'fox:1', 'fox:2']),
      read(['1'], 30n, ['preset:p', 'fox:1', 'fox:2']),
    ]);
    h.setLatest(fence(25n));
    h.subscriber();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.registry.affected(batch([['fox:2']], 1n)).size).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.evaluate).toHaveBeenCalledTimes(2);
    expect(h.evaluate.mock.calls[1][0]).toMatchObject({ lsn: 25n });
  });
});

// ---- SharedQueryRegistry -------------------------------------------------------------------------------------

describe('SharedQueryRegistry', () => {
  const query = (foxIds: string[], extra: Partial<BoardQuery> = {}): BoardQuery => ({
    herdEnvironment: 'LOCAL',
    selection: { foxIds },
    filters: {},
    groupBy: [],
    sort: { field: 'EAGLE_ID', direction: 'ASC' },
    limit: 10,
    ...extra,
  });
  const feed = {
    onBatch: () => () => undefined,
    latestRequiredReadVisibility: () => ({
      databaseSourceId: 'L1',
      lsn: 1n,
      observedOnStandby: false,
      xmax: 0n,
    }),
  } as unknown as ChangeJournalReader;
  const entryOptions = { ...OPTIONS, idleTtlMs: 10 };

  function registry(maxEntries = 100, counts: number[] = [], optionsRefreshMs = entryOptions.minRefreshMs) {
    vi.useFakeTimers();
    const evaluators: RegistryEvaluators = {
      readBoardResult: vi.fn(async (q: BoardQuery) => ({
        value: result([...(q.selection.foxIds ?? [])]),
        databaseSourceId: 'L1',
        lsn: 1n,
        keys: getSelectionDependencyKeys(q.selection),
      })),
      count: vi.fn(async () => ({
        value: counts.shift() ?? 0,
        databaseSourceId: 'L1',
        lsn: 1n,
        keys: ['fox:1'],
      })),
      options: vi.fn(async () => ({
        value: { otters: [], fangs: ['f'], tangles: [], tangleReasons: [], wolves: [], hawks: [], boars: [] },
        databaseSourceId: 'L1',
        lsn: 1n,
        keys: ['fox:1'],
      })),
      onError: () => undefined,
      now: Date.now,
    };
    const r = new SharedQueryRegistry(
      feed,
      {
        board: entryOptions,
        count: entryOptions,
        options: { ...entryOptions, minRefreshMs: optionsRefreshMs, idleTtlMs: 60_000 },
        maxEntries,
      },
      evaluators,
    );
    return { r, evaluators };
  }

  it('shares one entry between equal canonical queries and keeps distinct queries apart', async () => {
    const { r, evaluators } = registry();
    r.openBoard({ query: query(['2', '1']) }, () => undefined);
    r.openBoard({ query: query(['1', '2', '1']) }, () => undefined);
    r.openBoard({ query: query(['1'], { limit: 5 }) }, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(2);
    expect(r.stats().byKind.board).toEqual({ entries: 2, subscribers: 3, idle: 0 });
  });

  it('shares a count between boards that differ only in sort, grouping or limit, and publishes only total changes', async () => {
    const { r, evaluators } = registry(100, [812, 812, 813]);
    const seen: EntryUpdate<number>[] = [];
    r.openCount({ query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] }, filters: {} } }, (u) =>
      seen.push(u),
    );
    r.openCount({ query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] }, filters: {} } }, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(evaluators.count).toHaveBeenCalledTimes(1);
    const entry = [...(r as unknown as { entries: Map<string, SharedQuery<number>> }).entries.values()][0];
    entry.notify(batch([['fox:1']], 5n)); // same total (a membership swap): no count event
    await vi.advanceTimersByTimeAsync(1000);
    entry.notify(batch([['fox:1']], 6n)); // 812 → 813: one count event
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.filter((u) => u.kind === 'value').map((u) => (u as { value: number }).value)).toEqual([
      812, 813,
    ]);
  });

  it('evicts the longest-idle entry at the cap, and refuses when every entry is in use', async () => {
    const { r } = registry(2);
    const release = r.openBoard({ query: query(['1']) }, () => undefined);
    r.openBoard({ query: query(['2']) }, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    release();
    r.openBoard({ query: query(['3']) }, () => undefined); // evicts the idle ['1'] entry
    expect(r.stats().entries).toBe(2);
    expect(() => r.openBoard({ query: query(['4']) }, () => undefined)).toThrow(SharedQueryCapacityError);
  });

  it('spreads re-reads after a reset instead of re-reading every entry in the same tick', async () => {
    const { r, evaluators } = registry();
    for (const id of ['1', '2', '3']) r.openBoard({ query: query([id]) }, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(3);
    r.resetQueryResultsAndTrackedChanges('source_recovered');
    await vi.advanceTimersByTimeAsync(0);
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(4); // the first entry at once
    await vi.advanceTimersByTimeAsync(10);
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(10);
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(6);
  });

  it('reports projection lag as STALE and back to READY without aborting or re-reading anything', async () => {
    const { r, evaluators } = registry();
    const states: string[] = [];
    r.openBoard(
      { query: query(['1']) },
      (u) => u.kind === 'status' && states.push(`${u.state}:${u.reason ?? ''}`),
    );
    await vi.advanceTimersByTimeAsync(0);
    const pendingUpdates: PendingBoardUpdates = { pending: true, unknown: false, keys: ['fox:1'] };
    r.setPendingBoardUpdates(pendingUpdates);
    r.setPendingBoardUpdates(pendingUpdates); // no repeat while still pending
    await vi.advanceTimersByTimeAsync(1000);
    r.setPendingBoardUpdates(NO_PENDING_BOARD_UPDATES);
    await vi.advanceTimersByTimeAsync(1000);
    expect(states).toEqual(['LOADING:', 'STALE:projection_pending', 'READY:']);
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(1);
  });

  it('answers options on demand and revalidates an idle snapshot on reopening', async () => {
    const { r, evaluators } = registry();
    const options = await r.optionsNow({ query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] } } });
    expect(options.fangs).toEqual(['f']);
    const reopened = r.optionsNow({ query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] } } });
    await vi.advanceTimersByTimeAsync(1000);
    await reopened;
    expect(evaluators.options).toHaveBeenCalledTimes(2);
  });

  it('limits known projection lag to matching selections and retains a global fallback for unknown coverage', async () => {
    const { r, evaluators } = registry();
    const first: string[] = [],
      second: string[] = [];
    r.openBoard({ query: query(['1']) }, (update) => update.kind === 'status' && first.push(update.state));
    r.openBoard({ query: query(['2']) }, (update) => update.kind === 'status' && second.push(update.state));
    await vi.advanceTimersByTimeAsync(0);
    r.setPendingBoardUpdates({ pending: true, unknown: false, keys: ['fox:1'] });
    expect(first.at(-1)).toBe('STALE');
    expect(second).toEqual(['LOADING']);
    r.setPendingBoardUpdates({ pending: true, unknown: true, keys: [] });
    expect(second.at(-1)).toBe('STALE');
    r.setPendingBoardUpdates({ pending: false, unknown: false, keys: [] });
    expect(first.at(-1)).toBe('READY');
    expect(second.at(-1)).toBe('READY');
    expect(evaluators.readBoardResult).toHaveBeenCalledTimes(2);
    r.stop();
  });

  it('does not report READY when repair drained but its journal fence is still waiting to be read', async () => {
    const { r, evaluators } = registry();
    const states: string[] = [];
    r.openBoard({ query: query(['1']) }, (update) => update.kind === 'status' && states.push(update.state));
    await vi.advanceTimersByTimeAsync(0);
    r.setPendingBoardUpdates({ pending: true, unknown: false, keys: ['fox:1'] });
    r.dispatch(batch([['fox:1']], 2n));
    r.setPendingBoardUpdates({ pending: false, unknown: false, keys: [] });
    expect(states.at(-1)).toBe('STALE');
    vi.mocked(evaluators.readBoardResult).mockResolvedValueOnce({
      value: result(['1']),
      databaseSourceId: 'L1',
      lsn: 2n,
      keys: ['fox:1'],
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(states.at(-1)).toBe('READY');
    r.stop();
  });

  it('refuses an immediate options response while its projection is pending', async () => {
    const { r } = registry();
    r.setPendingBoardUpdates({ pending: true, unknown: false, keys: ['fox:1'] });
    await expect(
      r.optionsNow({ query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] } } }),
    ).rejects.toMatchObject({ reason: 'projection_pending' });
    r.stop();
  });

  it('allows the configured options refresh interval before timing out a reopened request', async () => {
    const { r: sharedRegistry, evaluators } = registry(100, [], 12_000);
    const request = { query: { herdEnvironment: 'LOCAL' as const, selection: { foxIds: ['1'] } } };
    await sharedRegistry.optionsNow(request);
    let settled = false;
    const reopened = sharedRegistry.optionsNow(request).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(10_001);
    expect(settled).toBe(false);
    expect(evaluators.options).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1999);
    await expect(reopened).resolves.toMatchObject({ fangs: ['f'] });
    expect(evaluators.options).toHaveBeenCalledTimes(2);
    sharedRegistry.stop();
  });
});

// ---- SelectedItemsStore --------------------------------------------------------------------------------------

describe('SelectedItemsStore', () => {
  it('interns equal selections from any socket once, shares the frozen value, and releases with the last holder', () => {
    const store = new SelectedItemsStore(1 << 20);
    const s1 = {};
    const s2 = {};
    const a = store.define(s1, { foxIds: ['2', '1'] });
    const b = store.define(s2, { foxIds: ['1', '2', '2'] });
    expect(a.handle).toBe(b.handle);
    const ra = store.resolve(s1, a.handle);
    const rb = store.resolve(s2, b.handle);
    expect(ra.selection).toBe(rb.selection);
    expect(ra.selection.foxIds).toEqual(['1', '2']);
    expect(Object.isFrozen(ra.selection.foxIds)).toBe(true);
    expect(ra.keys).toBe(rb.keys);
    expect(store.stats().selections).toBe(1);
    store.release(s1);
    expect(() => store.resolve(s1, a.handle)).toThrow(UnknownSelectedItemsError);
    expect(store.stats().selections).toBe(1);
    store.release(s2);
    expect(store.stats()).toEqual({ selections: 0, bytes: 0, holders: 0 });
  });

  it('holds an inline selection for one operation and refuses beyond the byte budget', () => {
    const store = new SelectedItemsStore(2000);
    const op = {};
    const held = store.hold(op, { wolfIds: ['7'] });
    expect(held.keys).toEqual(['wolf:7']);
    store.release(op, { wolfIds: ['7'] });
    expect(store.stats().selections).toBe(0);
    const many = Array.from({ length: 100 }, (_, i) => String(i));
    expect(() => store.define({}, { foxIds: many })).toThrow(SelectedItemsLimitError);
  });

  it('refuses a handle defined on another socket', () => {
    const store = new SelectedItemsStore(1 << 20);
    const { handle } = store.define({}, { foxIds: ['1'] });
    expect(() => store.resolve({}, handle)).toThrow(UnknownSelectedItemsError);
  });
});
