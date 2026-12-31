import '@angular/compiler';
import type { Action } from '@ngrx/store';
import type { BoardQueryInput, BoardResult } from '@herd/models';
import { firstValueFrom, Subscription } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  boardEventActions,
  BoardsActions,
  connectionActions,
  countEventActions,
  createHerdSocket,
  eagleViewActions,
  EagleViewsActions,
  eagleViewsFeature,
  filterOptionsActions,
  FilterOptionsPanelActions,
  getCachedEagleView,
  HerdApi,
  type HerdSocket,
  missingEagleViewsFeature,
  selectBoard,
  selectBoardFilterOptions,
  selectBoardSubscriptionRequests,
  selectCountSubscriptionRequests,
  selectFilterOptionsRequests,
  selectRequiredEagleViews,
  selectSavedBoard,
} from '../src';
import { createTestKnex, loadHerdFixture } from '../../service/test/fixtures/herd-fixture';
import {
  type InProcessService,
  requireFromDist,
  startInProcessService,
} from '../../service/test/helpers/in-process-service';
import { createTestStore } from './helpers/test-store';

const BOARD_ID = 'board-1';
const EAGLE_ID = '101';
const WAIT_TIMEOUT_MS = 15_000;
const WAIT_STEP_MS = 50;

const db = createTestKnex();
const store = createTestStore();
const streams = new Subscription();
let service: InProcessService;
let socket: HerdSocket;
let api: HerdApi;

const boardQuery = (overrides: Partial<BoardQueryInput> = {}): BoardQueryInput => ({
  characterType: 'OPERATIONAL',
  selection: { foxIds: ['301'], wolfIds: ['701'] },
  filters: {},
  groupBy: ['CLAN'],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  ...overrides,
});

const until = async <Value>(read: () => Value | undefined | false, waitedFor: string): Promise<Value> => {
  const startedAtMs = Date.now();

  while (Date.now() - startedAtMs < WAIT_TIMEOUT_MS) {
    const value = read();

    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }

  throw new Error(`No ${waitedFor} within ${WAIT_TIMEOUT_MS} ms`);
};

const readBoardResult = (): BoardResult | undefined => store.read(selectBoard(BOARD_ID))?.result;

const readGroupKeys = (): (string | null)[] | undefined => {
  const result = readBoardResult();

  return result?.rootGroupIds.map((groupId) => result.groups[groupId].key);
};

const readEagleVersion = (): string | undefined => {
  const cachedView = getCachedEagleView(store.read(eagleViewsFeature.selectROW), EAGLE_ID);

  return cachedView && !cachedView.stale ? cachedView.version : undefined;
};

const syncBoardRows = () => db.raw('SELECT board.sync_queued_eagles(500)');

beforeAll(async () => {
  await loadHerdFixture(db);
  service = await startInProcessService();
  await service.client.dispose();

  socket = createHerdSocket(`${service.httpUrl.replace('http', 'ws')}/graphql`);
  api = new HerdApi(socket, 'OPERATIONAL');

  const dispatch = (action: Action) => store.dispatch(action);

  streams.add(connectionActions(api).subscribe(dispatch));
  streams.add(boardEventActions(store.select(selectBoardSubscriptionRequests), api).subscribe(dispatch));
  streams.add(countEventActions(store.select(selectCountSubscriptionRequests), api).subscribe(dispatch));
  streams.add(filterOptionsActions(store.select(selectFilterOptionsRequests), api).subscribe(dispatch));
  streams.add(
    eagleViewActions(
      store.select(selectRequiredEagleViews),
      store.select(eagleViewsFeature.selectEagleViewsState),
      store.select(missingEagleViewsFeature.selectMissingEagleViewsState),
      api,
    ).subscribe(dispatch),
  );
});

afterAll(async () => {
  streams.unsubscribe();
  api.dispose();
  await socket.dispose();
  await service.app.close();
  await loadHerdFixture(db);
  await db.destroy();
});

describe('the client against the service', () => {
  it('opens a board and receives its tree of groups', async () => {
    store.dispatch(BoardsActions.boardOpened({ boardId: BOARD_ID, rootLabel: 'Den 1', query: boardQuery() }));

    const result = await until(readBoardResult, 'board result');

    expect(result.total).toBe(3);
    expect(readGroupKeys()).toEqual(['ambush', 'meadow', null]);
  });

  it('drops the result when the query changes and receives the result of the new query', async () => {
    store.dispatch(
      BoardsActions.boardQueryChanged({ boardId: BOARD_ID, query: boardQuery({ groupBy: [] }) }),
    );

    expect(readBoardResult()).toBeUndefined();

    const result = await until(readBoardResult, 'board result of the new query');

    expect(result.rootGroupIds).toEqual([]);
    expect(result.eagleIds).toEqual(['101', '102', '104']);
  });

  it('sends list filters, both-values filters and the latest event filter in the form the API takes', async () => {
    const filters: BoardQueryInput['filters'] = {
      clan: ['meadow', 'ridge'],
      isGrazingOptions: [true, false],
      latestEventAt: ['true'],
    };

    store.dispatch(
      BoardsActions.boardQueryChanged({ boardId: BOARD_ID, query: boardQuery({ groupBy: [], filters }) }),
    );

    const result = await until(readBoardResult, 'filtered board result');

    expect(store.read(selectBoard(BOARD_ID))?.error).toBeUndefined();
    expect(result.eagleIds).toEqual([EAGLE_ID]);
  });

  it('loads the filter options of the board selection only once the filter panel opens', async () => {
    expect(store.read(selectBoardFilterOptions(BOARD_ID))).toBeUndefined();

    store.dispatch(FilterOptionsPanelActions.opened({ boardId: BOARD_ID }));

    const options = await until(
      () => store.read(selectBoardFilterOptions(BOARD_ID))?.options,
      'filter options',
    );

    expect(options.wolves).toEqual([{ id: '701', name: 'Pack A' }]);
  });

  it('fetches a shown eagle, watches its version and fetches it again when the version changes', async () => {
    store.dispatch(
      EagleViewsActions.viewportChanged({ consumerId: 'rows', view: 'ROW', eagleIds: [EAGLE_ID] }),
    );

    const firstVersion = await until(readEagleVersion, 'eagle view');

    await db.raw('UPDATE herd.eagle SET "huntStatus" = ? WHERE id = ?', ['FULL', EAGLE_ID]);

    await until(() => {
      const version = readEagleVersion();

      return version !== undefined && version !== firstVersion;
    }, 'new eagle version');
  });

  it('connects again after the service closes the socket, opens the board again and watches the eagle again', async () => {
    const { WebSocketConnections } = requireFromDist('../../dist/api/graphql/web-socket-connections.js');
    const reconnected = firstValueFrom(socket.reconnected$);

    store.dispatch(BoardsActions.boardQueryChanged({ boardId: BOARD_ID, query: boardQuery() }));
    await until(readGroupKeys, 'grouped board result');

    const versionBeforeClose = await until(readEagleVersion, 'eagle view');

    service.app.get(WebSocketConnections, { strict: false }).closeAll('polling outage');
    await reconnected;

    await db.raw('UPDATE herd.eagle SET clan = ?, "huntStatus" = ? WHERE id = ?', ['ridge', 'NOT', EAGLE_ID]);
    await syncBoardRows();

    await until(() => readGroupKeys()?.includes('ridge'), 'board result after reconnecting');
    await until(() => {
      const version = readEagleVersion();

      return version !== undefined && version !== versionBeforeClose;
    }, 'eagle version after reconnecting');
  });

  it('keeps the count of a closed board', async () => {
    store.dispatch(BoardsActions.boardClosed({ boardId: BOARD_ID }));

    const total = await until(
      () => store.read(selectSavedBoard(BOARD_ID))?.latestTotal,
      'count of the closed board',
    );

    expect(total).toBe(3);
  });
});
