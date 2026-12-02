import { createEagleViewCache, getCachedEagleView } from '../src/eagle-views/eagle-view-cache';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { Action } from '@ngrx/store';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { BoardQuery, EagleView, EagleViewChange, EagleViewData, EagleViewRef } from '@herd/contract';
import {
  BoardsActions,
  boardsFeature,
  EntityVersionSubscriptionApi,
  EagleVersionSubscriptionSync,
  eagleViewActions,
  EagleViewsActions,
  eagleViewsFeature,
  EagleViewsState,
  eagleViewportsFeature,
  HerdGraphQLError,
  initialBoardsState,
  initialEagleViewsState,
  INTEREST_REQUIRES_SUBSCRIPTION,
  InterestRequest,
  selectFilterOptionsRequests,
  filterOptionsPanelsFeature,
  FilterOptionsPanelActions,
  selectWantedEagleViews,
  toBoardEvent,
  toFilterOptionsEvent,
  WantedEagleViews,
} from '../src';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const wanted = (entries: Array<[EagleView, string[]]>): WantedEagleViews =>
  new Map(entries.map(([view, ids]) => [view, new Set(ids)]));
const rowData = (eagleId: string, token: string): EagleViewData => ({
  eagleId,
  view: 'ROW',
  token,
  data: {},
});
const cacheWith = (entries: Record<string, { token: string; stale?: boolean }>): EagleViewsState => ({
  ...initialEagleViewsState,
  ROW: createEagleViewCache(
    Object.fromEntries(
      Object.entries(entries).map(([id, { token, stale }]) => [
        id,
        { token, data: {}, stale: stale ?? false },
      ]),
    ),
  ),
});

/** A fake api that records calls and resolves fetches from a fixed table of tokens. */
function fakeApi(tokens: Record<string, string> = {}) {
  const interest: Array<{ add: InterestRequest[]; remove: EagleViewRef[] }> = [];
  const fetched: string[][] = [];
  const api: EntityVersionSubscriptionApi & { failNext?; failFetches?: number } = {
    fetchEagles: vi.fn(async (_view: EagleView, ids: readonly string[]) => {
      fetched.push([...ids]);
      if (api.failFetches) {
        api.failFetches -= 1;
        return { views: [], failedIds: [...ids] };
      }
      return { views: ids.filter((id) => tokens[id]).map((id) => rowData(id, tokens[id])), failedIds: [] };
    }),
    updateVersionSubscriptions: vi.fn(
      async (add: readonly InterestRequest[], remove: readonly EagleViewRef[]) => {
        if (api.failNext) {
          const error = api.failNext;
          api.failNext = undefined;
          throw error;
        }
        interest.push({ add: [...add], remove: [...remove] });
        return add.length;
      },
    ),
  };
  return { api, interest, fetched };
}

describe('EagleInterestSync', () => {
  it('registers cached views with their token and fetches missing ones before registering them', async () => {
    const { api, interest, fetched } = fakeApi({ e2: 'fresh-2' });
    const actions: Action[] = [];
    const sync = new EagleVersionSubscriptionSync(api, (action) => actions.push(action));

    sync.update(wanted([['ROW', ['e1', 'e2']]]), cacheWith({ e1: { token: 't1' } }));
    await flush();

    expect(fetched).toEqual([['e2']]);
    expect(interest).toEqual([
      { add: [{ eagleId: 'e1', view: 'ROW', token: 't1' }], remove: [] },
      { add: [{ eagleId: 'e2', view: 'ROW', token: 'fresh-2' }], remove: [] },
    ]);
    expect(actions).toEqual([EagleViewsActions.viewsReceived({ views: [rowData('e2', 'fresh-2')] })]);
  });

  it('refetches a stale view without registering it again', async () => {
    const { api, interest, fetched } = fakeApi({ e1: 't1b' });
    const sync = new EagleVersionSubscriptionSync(api, () => undefined);
    sync.update(wanted([['ROW', ['e1']]]), cacheWith({ e1: { token: 't1' } }));
    await flush();
    sync.update(wanted([['ROW', ['e1']]]), cacheWith({ e1: { token: 't1', stale: true } }));
    await flush();
    expect(fetched).toEqual([['e1']]);
    expect(interest).toHaveLength(1);
  });

  it('unregisters and releases views no longer shown', async () => {
    const { api, interest } = fakeApi();
    const actions: Action[] = [];
    const sync = new EagleVersionSubscriptionSync(api, (action) => actions.push(action));
    sync.update(wanted([['ROW', ['e1', 'e2']]]), cacheWith({ e1: { token: 't1' }, e2: { token: 't2' } }));
    await flush();
    sync.update(wanted([['ROW', ['e2']]]), cacheWith({ e1: { token: 't1' }, e2: { token: 't2' } }));
    await flush();
    expect(interest[1]).toEqual({ add: [], remove: [{ eagleId: 'e1', view: 'ROW' }] });
    expect(actions).toContainEqual(EagleViewsActions.viewsReleased({ view: 'ROW', eagleIds: ['e1'] }));
  });

  it('does not refetch an eagle the service no longer has while it stays shown', async () => {
    const { api, fetched } = fakeApi({});
    const sync = new EagleVersionSubscriptionSync(api, () => undefined);
    sync.update(wanted([['ROW', ['gone']]]), cacheWith({}));
    await flush();
    sync.update(wanted([['ROW', ['gone']]]), cacheWith({}));
    await flush();
    expect(fetched).toEqual([['gone']]);
  });

  it('sends interest one request at a time and merges what queued meanwhile', async () => {
    const { api, interest } = fakeApi();
    const sync = new EagleVersionSubscriptionSync(api, () => undefined);
    sync.update(wanted([['ROW', ['e1']]]), cacheWith({ e1: { token: 't1' } }));
    // Before the first request resolves: e2 is shown and hidden again, e3 is shown.
    const cache = cacheWith({ e1: { token: 't1' }, e2: { token: 't2' }, e3: { token: 't3' } });
    sync.update(wanted([['ROW', ['e1', 'e2']]]), cache);
    sync.update(wanted([['ROW', ['e1', 'e3']]]), cache);
    await flush();
    expect(interest).toEqual([
      { add: [{ eagleId: 'e1', view: 'ROW', token: 't1' }], remove: [] },
      { add: [{ eagleId: 'e3', view: 'ROW', token: 't3' }], remove: [{ eagleId: 'e2', view: 'ROW' }] },
    ]);
  });

  it('retries interest the service refused because eagleChanges was not registered yet', async () => {
    const { api, interest } = fakeApi();
    api.failNext = new HerdGraphQLError('not yet', [INTEREST_REQUIRES_SUBSCRIPTION]);
    const sync = new EagleVersionSubscriptionSync(api, () => undefined, { retryDelayMs: 5 });
    sync.update(wanted([['ROW', ['e1']]]), cacheWith({ e1: { token: 't1' } }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(interest).toEqual([{ add: [{ eagleId: 'e1', view: 'ROW', token: 't1' }], remove: [] }]);
    sync.dispose();
  });

  it('reports transient failures and registers the eagles again on the next update', async () => {
    const { api, interest } = fakeApi();
    api.failNext = new HerdGraphQLError('temporarily unavailable', ['INTERNAL_SERVER_ERROR']);
    const actions: Action[] = [];
    const sync = new EagleVersionSubscriptionSync(api, (action) => actions.push(action));
    const cache = cacheWith({ e1: { token: 't1' } });
    sync.update(wanted([['ROW', ['e1']]]), cache);
    await flush();
    expect(actions).toEqual([
      EagleViewsActions.syncFailed({ message: 'temporarily unavailable', at: expect.any(Number) }),
    ]);
    sync.update(wanted([['ROW', ['e1']]]), cache);
    await flush();
    expect(interest).toEqual([{ add: [{ eagleId: 'e1', view: 'ROW', token: 't1' }], remove: [] }]);
  });
});

describe('eagleViewActions', () => {
  it('forwards pushed changes, and after a reconnect marks everything stale and registers again', async () => {
    const { api, interest } = fakeApi({ e1: 't1' });
    const changes = new Subject<EagleViewChange[]>();
    const reconnected = new Subject<void>();
    const cache$ = new BehaviorSubject<EagleViewsState>(cacheWith({ e1: { token: 't1' } }));
    const actions: Action[] = [];
    const subscription = eagleViewActions(of(wanted([['ROW', ['e1']]])), cache$, {
      ...api,
      eagleChanges: () => changes,
      reconnected$: reconnected,
    }).subscribe((action) => actions.push(action));
    await flush();

    changes.next([{ eagleId: 'e1', view: 'ROW', token: 't2' }]);
    expect(actions).toContainEqual(
      EagleViewsActions.changesReceived({ changes: [{ eagleId: 'e1', view: 'ROW', token: 't2' }] }),
    );

    reconnected.next();
    expect(actions).toContainEqual(EagleViewsActions.allMarkedStale());
    cache$.next(cacheWith({ e1: { token: 't1', stale: true } }));
    await flush();
    expect(interest.map((call) => call.add)).toEqual([
      [{ eagleId: 'e1', view: 'ROW', token: 't1' }],
      [{ eagleId: 'e1', view: 'ROW', token: 't1' }], // registered again on the new socket, after a refetch
    ]);
    subscription.unsubscribe();
  });
});

describe('client state for views and options', () => {
  it('marks every cached view stale', () => {
    const state = eagleViewsFeature.reducer(
      cacheWith({ e1: { token: 't1' } }),
      EagleViewsActions.allMarkedStale(),
    );
    expect(getCachedEagleView(state.ROW, 'e1').stale).toBe(true);
  });

  it('unions the viewports of all consumers per view and ignores unchanged reports', () => {
    const reducer = eagleViewportsFeature.reducer;
    let state = reducer(
      {},
      EagleViewsActions.viewportChanged({ consumerId: 'a', view: 'ROW', eagleIds: ['e1', 'e2'] }),
    );
    state = reducer(
      state,
      EagleViewsActions.viewportChanged({ consumerId: 'b', view: 'ROW', eagleIds: ['e2', 'e3'] }),
    );
    state = reducer(
      state,
      EagleViewsActions.viewportChanged({ consumerId: 'card', view: 'CARD', eagleIds: ['e9'] }),
    );
    expect(
      reducer(
        state,
        EagleViewsActions.viewportChanged({ consumerId: 'a', view: 'ROW', eagleIds: ['e1', 'e2'] }),
      ),
    ).toBe(state);
    const union = selectWantedEagleViews.projector(state);
    expect([...union.get('ROW')!].sort()).toEqual(['e1', 'e2', 'e3']);
    expect([...union.get('CARD')!]).toEqual(['e9']);
  });

  it('asks for one filter-options subscription per distinct selection among boards with an open filter panel', () => {
    const query = (wolfIds: string[], groupBy: BoardQuery['groupBy']): BoardQuery => ({
      herdEnvironment: 'LOCAL',
      selection: { wolfIds },
      filters: {},
      groupBy,
      sort: { field: 'GROVE_RANK', direction: 'ASC' },
      limit: 500,
    });
    let state = initialBoardsState;
    state = boardsFeature.reducer(
      state,
      BoardsActions.boardOpened({ boardId: 'a', rootLabel: 'A', query: query(['w1', 'w2'], []) }),
    );
    state = boardsFeature.reducer(
      state,
      BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query: query(['w2', 'w1'], ['FANG']) }),
    );
    state = boardsFeature.reducer(
      state,
      BoardsActions.boardOpened({ boardId: 'c', rootLabel: 'C', query: query(['w3'], []) }),
    );
    expect(selectFilterOptionsRequests.projector(state.boards, {})).toEqual([]); // on demand: no panel open
    let panels = filterOptionsPanelsFeature.reducer(
      undefined,
      FilterOptionsPanelActions.opened({ boardId: 'a' }),
    );
    panels = filterOptionsPanelsFeature.reducer(panels, FilterOptionsPanelActions.opened({ boardId: 'b' }));
    panels = filterOptionsPanelsFeature.reducer(panels, FilterOptionsPanelActions.opened({ boardId: 'c' }));
    const requests = selectFilterOptionsRequests.projector(state.boards, panels);
    expect(requests.map((request) => request.query.selection)).toEqual([
      { wolfIds: ['w1', 'w2'] },
      { wolfIds: ['w3'] },
    ]);
    panels = filterOptionsPanelsFeature.reducer(panels, FilterOptionsPanelActions.closed({ boardId: 'c' }));
    panels = filterOptionsPanelsFeature.reducer(panels, BoardsActions.boardClosed({ boardId: 'a' }));
    expect(selectFilterOptionsRequests.projector(state.boards, panels).map((r) => r.query.selection)).toEqual(
      [{ wolfIds: ['w2', 'w1'] }],
    );
  });
});

describe('wire events', () => {
  it('turns nullable GraphQL board events into snapshot or status events', () => {
    const result = { total: 0, limit: 500, truncated: false, eagleIds: [], rootGroupIds: [], groups: {} };
    expect(
      toBoardEvent({
        kind: 'snapshot',
        boardId: 'b',
        epoch: 'e',
        revision: 2,
        state: null,
        reason: null,
        result,
      }),
    ).toEqual({
      kind: 'snapshot',
      boardId: 'b',
      epoch: 'e',
      revision: 2,
      result,
    });
    expect(
      toBoardEvent({
        kind: 'status',
        boardId: 'b',
        epoch: null,
        revision: null,
        state: 'STALE',
        reason: 'db down',
        result: null,
      }),
    ).toEqual({
      kind: 'status',
      boardId: 'b',
      state: 'STALE',
      reason: 'db down',
    });
  });

  it('turns filter-options events into options or status events', () => {
    expect(
      toFilterOptionsEvent({
        kind: 'status',
        epoch: null,
        revision: null,
        options: null,
        state: 'FAILED',
        reason: null,
      }),
    ).toEqual({
      kind: 'status',
      state: 'FAILED',
    });
  });
});
