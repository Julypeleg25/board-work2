import { getCachedEagleView, cachedEagleViewEntries } from '../src/eagle-views/eagle-view-cache';
// End to end: the client's effect streams and reducers against the built service over a real graphql-ws socket.
// Needs `npm run build` and `npm run db:test:up`.
import '@angular/compiler';
import { ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Action, ActionReducer, MemoizedSelector } from '@ngrx/store';
import { BehaviorSubject, distinctUntilChanged, firstValueFrom, map, Observable, Subscription } from 'rxjs';
import { BoardQuery, BoardEvent } from '@herd/contract';
import { filter, timeout } from 'rxjs';
import {
  boardEventActions,
  connectionActions,
  connectionFeature,
  BoardsActions,
  countEventActions,
  hasBadge,
  savedBoardsFeature,
  selectCountSubscriptionRequests,
  boardsFeature,
  createHerdSocket,
  eagleViewActions,
  EagleViewsActions,
  eagleViewsFeature,
  eagleViewportsFeature,
  filterOptionsActions,
  filterOptionsFeature,
  filterOptionsPanelsFeature,
  FilterOptionsPanelActions,
  filterOptionsKey,
  HerdApi,
  HerdSocket,
  MapActions,
  mapVisibilityFeature,
  selectMapFeatures,
  selectMapViewport,
  selectBoardSubscriptionRequests,
  selectFilterOptionsRequests,
  selectWantedEagleViews,
} from '../src';
import { createTestKnex, loadHerdFixture } from '../../service/test/fixtures/herd-fixture';
import { loadServiceConfig } from '../../service/src/config/service-config';

const PORT = 3997;
const db = createTestKnex();
let service: ChildProcess;
let socket: HerdSocket;
let api: HerdApi;
const subscriptions = new Subscription();

/** The four client features with NgRx's own reducers and selectors, without an Angular injector. */
function createStore() {
  const reducers: Record<string, ActionReducer<unknown, Action>> = {
    connection: connectionFeature.reducer as ActionReducer<unknown, Action>,
    boards: boardsFeature.reducer as ActionReducer<unknown, Action>,
    savedBoards: savedBoardsFeature.reducer as ActionReducer<unknown, Action>,
    filterOptions: filterOptionsFeature.reducer as ActionReducer<unknown, Action>,
    filterOptionsPanels: filterOptionsPanelsFeature.reducer as ActionReducer<unknown, Action>,
    eagleViews: eagleViewsFeature.reducer as ActionReducer<unknown, Action>,
    eagleViewports: eagleViewportsFeature.reducer as ActionReducer<unknown, Action>,
    mapVisibility: mapVisibilityFeature.reducer as ActionReducer<unknown, Action>,
  };
  const init = { type: '@test/init' };
  const state$ = new BehaviorSubject<Record<string, unknown>>(
    Object.fromEntries(Object.entries(reducers).map(([key, reducer]) => [key, reducer(undefined, init)])),
  );
  return {
    dispatch(action: Action) {
      const current = state$.value;
      state$.next(
        Object.fromEntries(
          Object.entries(reducers).map(([key, reducer]) => [key, reducer(current[key], action)]),
        ),
      );
    },
    select<T>(selector: MemoizedSelector<object, T>): Observable<T> {
      return state$.pipe(
        map((state) => selector(state)),
        distinctUntilChanged(),
      );
    },
    snapshot<T>(selector: MemoizedSelector<object, T>): T {
      return selector(state$.value);
    },
  };
}

async function waitUntil<T>(
  read: () => T | undefined | false,
  label: string,
  timeoutMs = 15_000,
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${label}`);
}

const store = createStore();
const selectBoards = boardsFeature.selectBoards;
const selectRow = eagleViewsFeature.selectROW;

const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { wolfIds: ['701', '702'] },
  filters: {},
  groupBy: ['WOLF'],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 5000,
};

beforeAll(async () => {
  await loadHerdFixture(db);
  service = spawn(process.execPath, [join(__dirname, '../../service/dist/main.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      HERD_PG_URL: process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
    },
    stdio: 'ignore',
  });
  const start = Date.now();
  for (;;) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/readiness`)).ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() - start > 60_000) throw new Error('service did not start');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  socket = createHerdSocket(`ws://127.0.0.1:${PORT}/graphql`);
  api = new HerdApi(socket);
  const dispatch = (action: Action) => store.dispatch(action);
  subscriptions.add(connectionActions(api).subscribe(dispatch));
  subscriptions.add(
    boardEventActions(store.select(selectBoardSubscriptionRequests), api).subscribe(dispatch),
  );
  subscriptions.add(
    countEventActions(store.select(selectCountSubscriptionRequests), api).subscribe(dispatch),
  );
  subscriptions.add(filterOptionsActions(store.select(selectFilterOptionsRequests), api).subscribe(dispatch));
  subscriptions.add(
    eagleViewActions(
      store.select(selectWantedEagleViews),
      store.select(eagleViewsFeature.selectEagleViewsState),
      api,
      {
        retryDelayMs: 50,
      },
    ).subscribe(dispatch),
  );
}, 120_000);

afterAll(async () => {
  subscriptions.unsubscribe();
  api?.dispose();
  await socket?.dispose();
  service?.kill();
  await db.destroy();
});

describe('client against the service', () => {
  it('reports owning-pod interest limits and rejects interest sent over HTTP', async () => {
    expect(await api.interestLimits()).toEqual({ ROW: 2000, CARD: 200, MAP: 60_000 });
    const response = await fetch(`http://127.0.0.1:${PORT}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'mutation { setEagleInterest(add: [{ eagleId: "101", view: ROW }]) { watched } }',
      }),
    });
    const result = await response.json();
    expect(result).toMatchObject({ errors: [{ extensions: { code: 'INTEREST_REQUIRES_SOCKET' } }] });
  });
  it('opens ten boards without creating an options entry or options SQL evaluation', async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `eagle-${index}`);
    for (const boardId of ids)
      store.dispatch(BoardsActions.boardOpened({ boardId, rootLabel: 'Eagle', query }));
    await waitUntil(
      () => ids.every((id) => store.snapshot(selectBoards)[id]?.state === 'READY'),
      'ten idle boards',
    );
    const metrics = await (await fetch(`http://127.0.0.1:${PORT}/metrics`)).text();
    expect(metrics).toContain('herd_registry_entries{kind="options",state="active"} 0');
    expect(metrics).toContain('herd_registry_entries{kind="options",state="idle"} 0');
    expect(
      metrics
        .split('\n')
        .filter(
          (line) => line.startsWith('herd_evaluation_seconds_count{') && line.includes('registry="options"'),
        )
        .every((line) => line.endsWith(' 0')),
    ).toBe(true);
    for (const boardId of ids) store.dispatch(BoardsActions.boardClosed({ boardId }));
  });

  it('fetches a fresh source-only option label immediately on reopening an idle on-eagle query', async () => {
    const optionsQuery = { herdEnvironment: 'LOCAL' as const, selection: { wolfIds: ['999929'] } };
    await db.raw(`INSERT INTO herd.wolf(id,name) VALUES('999929','before-eagle')`);
    expect((await firstValueFrom(api.filterOptionsNow(optionsQuery))).wolves).toEqual([
      { id: '999929', name: 'before-eagle' },
    ]);
    await db.raw(`UPDATE herd.wolf SET name='after-eagle' WHERE id='999929'`);
    expect((await firstValueFrom(api.filterOptionsNow(optionsQuery))).wolves).toEqual([
      { id: '999929', name: 'after-eagle' },
    ]);
    await db.raw(`DELETE FROM herd.wolf WHERE id='999929'`);
  });

  it('accepts Herd grouping names over GraphQL without changing saved group identities', async () => {
    const events = socket.subscribe<BoardEvent>(
      `subscription HerdGroups($query: BoardQueryInput!) {
      board(boardId: "herd-groups", query: $query) { kind boardId epoch revision state reason result }
    }`,
      {
        query: {
          herdEnvironment: 'LOCAL',
          selection: { eagleIds: ['101'] },
          filters: {},
          groupBy: ['ACTIVE_PLAN'],
          limit: 10000,
        },
      },
      'board',
    );
    const snapshot = await firstValueFrom(
      events.pipe(
        filter((event) => event.kind === 'snapshot'),
        timeout(10000),
      ),
    );
    expect(snapshot.kind).toBe('snapshot');
    if (snapshot.kind === 'snapshot') {
      expect(snapshot.result.total).toBe(1);
      expect(Object.values(snapshot.result.groups).map((group) => group.option)).toEqual(['WOLF']);
    }
  });

  it('decodes a combined Unicode plan group within the response budget without shortening its identity', async () => {
    const planIds = Array.from({ length: 100 }, (_, index) => String(900100 + index));
    const namePrefix = '\u754c'.repeat(40);
    try {
      await db.raw(
        `INSERT INTO herd.wolf(id, name, "preyIds")
         SELECT (900100 + position)::text, ? || lpad(position::text, 3, '0'), ARRAY[eagle."featherCode"]
         FROM generate_series(0, 99) AS position CROSS JOIN herd.eagle eagle WHERE eagle.id = '101'`,
        [namePrefix],
      );
      const reference = await db.raw<{ rows: { label: string }[] }>(
        `SELECT string_agg(DISTINCT plan.name, ', ' ORDER BY plan.name) AS label
         FROM herd.wolf plan JOIN herd.eagle eagle ON eagle."featherCode" = ANY(plan."preyIds")
         WHERE eagle.id = '101'`,
      );
      const label = reference.rows[0].label;
      const groupId = `WOLF=${encodeURIComponent(label).replace(/~/g, '%7E')}`;
      expect(groupId.length).toBeGreaterThan(32_000); // The previous per-path ceiling rejected this valid group.
      const snapshot = await firstValueFrom(
        api
          .boardEvents('combined-unicode-plan-label', {
            ...query,
            selection: { eagleIds: ['101'] },
            groupBy: ['WOLF'],
          })
          .pipe(
            filter((event) => event.kind === 'snapshot'),
            timeout(10000),
          ),
      );
      expect(snapshot.kind).toBe('snapshot');
      if (snapshot.kind !== 'snapshot') throw new Error('Expected a board snapshot');
      expect(snapshot.result.rootGroupIds).toEqual([groupId]);
      expect(snapshot.result.groups[groupId]).toMatchObject({
        key: label,
        eagleIds: ['101'],
        eagleCount: 1,
        fullEagleCount: 1,
      });
      expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThan(
        loadServiceConfig({}).admission.maxOutboundBytes,
      );
    } finally {
      await db('herd.wolf').whereIn('id', planIds).delete();
    }
  });

  it('rejects the unsupported grouping over GraphQL', async () => {
    const events = socket.subscribe<BoardEvent>(
      `subscription UnverifiedGroup($query: BoardQueryInput!) {
      board(boardId: "unverified-group", query: $query) { kind boardId }
    }`,
      {
        query: {
          herdEnvironment: 'LOCAL',
          selection: { eagleIds: ['101'] },
          groupBy: ['UNKNOWN_GROUP'],
        },
      },
      'board',
    );
    await expect(firstValueFrom(events)).rejects.toMatchObject({ codes: ['BAD_USER_INPUT'] });
  });

  it('opens a board and receives its grouped snapshot', async () => {
    store.dispatch(BoardsActions.boardOpened({ boardId: '501', rootLabel: 'Wolves', query }));
    const board = await waitUntil(() => {
      const entry = store.snapshot(selectBoards)['501'];
      return entry?.state === 'READY' && entry;
    }, 'the first snapshot');
    expect(board.result?.total).toBe(3);
    expect(board.result?.rootGroupIds.length).toBeGreaterThan(0);
  });

  it('loads no filter options until the filter panel opens, then subscribes to the board selection', async () => {
    const key = filterOptionsKey({ herdEnvironment: query.herdEnvironment, selection: query.selection });
    expect(store.snapshot(filterOptionsFeature.selectFilterOptionsState)[key]).toBeUndefined();
    store.dispatch(FilterOptionsPanelActions.opened({ boardId: '501' }));
    const entry = await waitUntil(() => {
      const options = store.snapshot(filterOptionsFeature.selectFilterOptionsState)[key];
      return options?.state === 'READY' && options;
    }, 'filter options');
    expect(entry.options?.wolves.map((wolf) => wolf.id)).toEqual(['701', '702']);
  });

  it('marks a live board stale when its feed fails and recovers without a second source write', async () => {
    const before = store.snapshot(selectBoards)['501'];
    await db.raw(
      'ALTER TABLE board.change_log_deletion_progress RENAME TO change_log_deletion_progress_unavailable',
    );
    try {
      await waitUntil(() => store.snapshot(selectBoards)['501']?.state === 'STALE', 'feed failure status');
      expect(store.snapshot(selectBoards)['501'].result).toEqual(before.result);
      await db.raw(`UPDATE herd.eagle SET remark='during-feed-outage' WHERE id='101'`);
    } finally {
      await db.raw(
        'ALTER TABLE board.change_log_deletion_progress_unavailable RENAME TO change_log_deletion_progress',
      );
    }
    await waitUntil(() => {
      const entry = store.snapshot(selectBoards)['501'];
      return entry?.state === 'READY' && entry.epoch === before.epoch;
    }, 'feed recovery without an epoch reset');
  });

  it('keeps a live board stale while durable projection work is pending', async () => {
    await db.raw(
      `INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source,attempts) VALUES(0,ARRAY[101]::text[],'manual','e2e-pending',5)`,
    );
    try {
      await waitUntil(
        () => store.snapshot(selectBoards)['501']?.state === 'STALE',
        'pending projection status',
      );
    } finally {
      await db.raw(`DELETE FROM board.queued_row_refresh WHERE source='e2e-pending'`);
    }
    await waitUntil(
      () => store.snapshot(selectBoards)['501']?.state === 'READY',
      'projection recovery snapshot',
    );
  });

  it('fetches and watches the eagles a viewport shows, and refreshes them when their displayed data changes', async () => {
    const result = store.snapshot(selectBoards)['501'].result!;
    const eagleIds = [...new Set(Object.values(result.groups).flatMap((group) => group.eagleIds))];
    store.dispatch(EagleViewsActions.viewportChanged({ consumerId: 'board:b1', view: 'ROW', eagleIds }));
    const rows = await waitUntil(() => {
      const cache = store.snapshot(selectRow);
      return (
        eagleIds.every((id) => {
          const cached = getCachedEagleView(cache, id);
          return cached && !cached.stale;
        }) && cache
      );
    }, 'the ROW views');
    const before = getCachedEagleView(rows, '101')!;

    await db.raw(`UPDATE herd.fox SET name = 'Den One (client)' WHERE id = '301'`);
    const after = await waitUntil(() => {
      const cached = getCachedEagleView(store.snapshot(selectRow), '101');
      return cached && !cached.stale && cached.token !== before.token && cached;
    }, 'the refreshed e1 row');
    expect(after.data['foxName']).toBe('Den One (client)');
  });

  it('reopens only the board whose query changed and keeps the shared filter options', async () => {
    store.dispatch(BoardsActions.boardQueryChanged({ boardId: '501', query: { ...query, groupBy: [] } }));
    const board = await waitUntil(() => {
      const entry = store.snapshot(selectBoards)['501'];
      return entry?.state === 'READY' && entry.result?.rootGroupIds.length === 0 && entry;
    }, 'the ungrouped snapshot');
    expect(board.result?.eagleIds).toHaveLength(3);
  });

  it('draws the eagles whose eye is open from their MAP views', async () => {
    store.dispatch(MapActions.eaglesToggled({ eagleIds: ['101', '102'], show: true }));
    const { eagleIds } = store.snapshot(selectMapViewport);
    expect(eagleIds).toEqual(['102', '101']); // the board's display order (GROVE_RANK), not id order (D14)
    store.dispatch(EagleViewsActions.viewportChanged({ consumerId: 'map', view: 'MAP', eagleIds }));
    const features = await waitUntil(() => {
      const drawn = store.snapshot(selectMapFeatures);
      return drawn.length === 2 && drawn;
    }, 'the map features');
    expect(features).toEqual([
      { eagleId: '102', longitude: 35.21, latitude: 31.77, huntStatus: 'FULL' },
      { eagleId: '101', longitude: 34.78, latitude: 32.08, huntStatus: 'NOT' },
    ]);
    store.dispatch(EagleViewsActions.viewportClosed({ consumerId: 'map' }));
  });

  it('releases filter options and cached views when the board and its viewport close', async () => {
    const key = filterOptionsKey({ herdEnvironment: query.herdEnvironment, selection: query.selection });
    store.dispatch(EagleViewsActions.viewportClosed({ consumerId: 'board:b1' }));
    store.dispatch(BoardsActions.boardClosed({ boardId: '501' }));
    await waitUntil(
      () =>
        store.snapshot(filterOptionsFeature.selectFilterOptionsState)[key] === undefined &&
        Array.from(cachedEagleViewEntries(store.snapshot(selectRow))).length === 0,
      'the release',
    );
  });

  it('keeps the exact total of a closed board and badges it only when the total changes', async () => {
    const saved = () => store.snapshot(savedBoardsFeature.selectBoards)['501'];
    await waitUntil(() => saved()?.latestTotal === 3 && saved(), 'the first count of the closed board');
    expect(hasBadge(saved())).toBe(false);

    // a change that keeps the total (a label): no badge
    await db.raw(`UPDATE herd.wolf SET name = 'Pack A renamed' WHERE id = '701'`);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(hasBadge(saved())).toBe(false);

    // an eagle leaves the board: 3 → 2, badge
    await db.raw(
      `UPDATE herd.wolf SET "preyIds" = array_remove("preyIds", '00000000-0000-4000-8000-000000000005') WHERE id = '702'`,
    );
    await waitUntil(() => saved()?.latestTotal === 2 && saved(), 'the changed count');
    expect(hasBadge(saved())).toBe(true);

    // reopening presents the new total: the badge clears
    store.dispatch(
      BoardsActions.boardOpened({ boardId: '501', rootLabel: 'Wolves', query: { ...query, groupBy: [] } }),
    );
    await waitUntil(() => store.snapshot(selectBoards)['501']?.result?.total === 2, 'the reopened board');
    expect(hasBadge(saved())).toBe(false);
  });
});
