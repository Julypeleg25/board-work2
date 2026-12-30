import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardQueryFetcher } from '../../../src/board/query/board-query-fetcher';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/eagle-selection/preset-selection.constants';
import type { ExpandedPresetSelection } from '../../../src/eagle-selection/preset-selection.types';
import { SharedQueryRegistry } from '../../../src/board/shared-queries/shared-query-registry';
import { countFilterOptions } from '../../../src/board/shared-queries/shared-query-registry.utils';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import type { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';
import { flushPromises } from '../../helpers/flush-promises';
import {
  createBoardQuery,
  createChange,
  createCountQuery,
  EMPTY_FILTER_OPTIONS,
} from '../../helpers/test-data';

const EMPTY_BOARD_RESULT = {
  total: 0,
  limitedCount: 0,
  eagleIds: [],
  rootGroupIds: [],
  groups: {},
};

const createRegistry = () => {
  const state = {
    isChangePollingAvailable: true,
    boardCount: 2,
    searchedEagleIds: ['101'],
    countExpandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION as ExpandedPresetSelection,
  };
  const boardQueryFetcher = {
    fetchBoardResult: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: EMPTY_BOARD_RESULT,
      expandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION,
    })),
    fetchBoardCount: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: state.boardCount,
      expandedPresetSelection: state.countExpandedPresetSelection,
    })),
    fetchFilterOptions: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: EMPTY_FILTER_OPTIONS,
      expandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION,
    })),
    fetchEagleSearchResult: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: state.searchedEagleIds,
      expandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION,
    })),
  };
  const databaseChangeMonitor = {
    getIsChangePollingAvailable: () => state.isChangePollingAvailable,
  };
  const registry = new SharedQueryRegistry(
    boardQueryFetcher as unknown as BoardQueryFetcher,
    databaseChangeMonitor as unknown as DatabaseChangeMonitor,
  );

  return { registry, boardQueryFetcher, state };
};

describe('shared query registry utils', () => {
  it('counts the options of all filters together', () => {
    expect(countFilterOptions(EMPTY_FILTER_OPTIONS)).toBe(0);
    expect(countFilterOptions({ ...EMPTY_FILTER_OPTIONS, fangs: ['bite', 'claw'], tangles: ['knot'] })).toBe(
      3,
    );
  });
});

describe('SharedQueryRegistry', () => {
  beforeEach(() => Logger.overrideLogger(false));

  describe('sharing', () => {
    it('runs one fetch for equal queries that differ only in id order and duplicates', async () => {
      const { registry, boardQueryFetcher } = createRegistry();
      const firstListener = vi.fn();
      const secondListener = vi.fn();

      registry.subscribeToBoardCount(
        createCountQuery({ selection: { foxIds: ['f1', 'f2'] } }),
        firstListener,
      );
      registry.subscribeToBoardCount(
        createCountQuery({ selection: { foxIds: ['f2', 'f1', 'f1'] } }),
        secondListener,
      );
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
      expect(firstListener).toHaveBeenCalledWith(2);
      expect(secondListener).toHaveBeenCalledWith(2);
      expect(registry.getQueryAndListenerCounts().count).toEqual({ queryCount: 1, listenerCount: 2 });
    });

    it('fetches with the normalized query', async () => {
      const { registry, boardQueryFetcher } = createRegistry();

      registry.subscribeToBoardCount(
        createCountQuery({ selection: { foxIds: ['f2', 'f1'] }, filters: { fang: ['b', 'a'], tangle: [] } }),
        vi.fn(),
      );
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount.mock.calls[0][0]).toEqual(
        createCountQuery({ selection: { foxIds: ['f1', 'f2'] }, filters: { fang: ['a', 'b'] } }),
      );
    });

    it('keeps queries with different filters, and queries of different kinds, apart', async () => {
      const { registry, boardQueryFetcher } = createRegistry();

      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      registry.subscribeToBoardCount(createCountQuery({ filters: { fang: ['bite'] } }), vi.fn());
      registry.subscribeToBoardResults(createBoardQuery(), vi.fn());
      registry.subscribeToFilterOptions(createCountQuery(), vi.fn());
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(2);
      expect(boardQueryFetcher.fetchBoardResult).toHaveBeenCalledTimes(1);
      expect(boardQueryFetcher.fetchFilterOptions).toHaveBeenCalledTimes(1);
      expect(registry.getQueryAndListenerCounts()).toEqual({
        board: { queryCount: 1, listenerCount: 1 },
        count: { queryCount: 2, listenerCount: 2 },
        filter_options: { queryCount: 1, listenerCount: 1 },
        eagle_search: { queryCount: 0, listenerCount: 0 },
      });
    });

    it('creates a fresh query, with a fresh fetch, after the previous one was released', async () => {
      const { registry, boardQueryFetcher } = createRegistry();

      registry.subscribeToBoardCount(createCountQuery(), vi.fn())();
      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(2);
    });
  });

  describe('change notifications', () => {
    it('refetches the queries whose selection matches the change and delivers the new result', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      const matchingListener = vi.fn();
      const otherListener = vi.fn();
      registry.subscribeToBoardCount(createCountQuery({ selection: { foxIds: ['f1'] } }), matchingListener);
      registry.subscribeToBoardCount(createCountQuery({ selection: { foxIds: ['f2'] } }), otherListener);
      await flushPromises();
      state.boardCount = 3;

      registry.onDatabaseChanges([createChange({ changeKeys: ['eagle:101', 'fox:f1'] })]);
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(3);
      expect(matchingListener.mock.calls).toEqual([[2], [3]]);
      expect(otherListener.mock.calls).toEqual([[2]]);
    });

    it('refetches filter options, and only those, when any option source row changes', async () => {
      const { registry, boardQueryFetcher } = createRegistry();
      registry.subscribeToFilterOptions(createCountQuery(), vi.fn());
      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      await flushPromises();

      registry.onDatabaseChanges([
        createChange({
          kind: CHANGE_KIND.SOURCE_ROW,
          changeKeys: ['options:*'],
          queryImpact: QUERY_IMPACT.FILTER_OPTIONS,
        }),
      ]);
      await flushPromises();

      expect(boardQueryFetcher.fetchFilterOptions).toHaveBeenCalledTimes(2);
      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
    });

    it('refetches an eagle search when the moose code of one of its eagles changes', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      const listener = vi.fn();
      registry.subscribeToEagleSearch(
        createCountQuery({ selection: { eagleIds: ['101', '102'] }, filters: { mooseCodes: ['אב'] } }),
        listener,
      );
      await flushPromises();
      state.searchedEagleIds = ['101', '102'];

      registry.onDatabaseChanges([
        createChange({ changedId: '103', changeKeys: ['eagle:103'], changedFields: ['moose_code'] }),
        createChange({ changedId: '102', changeKeys: ['eagle:102'], changedFields: ['remark'] }),
      ]);
      await flushPromises();
      expect(boardQueryFetcher.fetchEagleSearchResult).toHaveBeenCalledTimes(1);

      registry.onDatabaseChanges([
        createChange({ changedId: '102', changeKeys: ['eagle:102'], changedFields: ['moose_code'] }),
      ]);
      await flushPromises();

      expect(boardQueryFetcher.fetchEagleSearchResult).toHaveBeenCalledTimes(2);
      expect(listener.mock.calls).toEqual([[['101']], [['101', '102']]]);
    });

    it('follows the ids a preset expands to, so a change to one of them refetches the query', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      state.countExpandedPresetSelection = { foxIds: ['f9'], owlIds: [], boarIds: [] };
      registry.subscribeToBoardCount(createCountQuery({ selection: { presetIds: ['p1'] } }), vi.fn());
      await flushPromises();
      const fetchCountAfterSetup = boardQueryFetcher.fetchBoardCount.mock.calls.length;

      registry.onDatabaseChanges([createChange({ changeKeys: ['fox:f9'] })]);
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount.mock.calls.length).toBe(fetchCountAfterSetup + 1);
    });

    it('stops notifying a query after its last listener left', async () => {
      const { registry, boardQueryFetcher } = createRegistry();
      const unsubscribe = registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      await flushPromises();

      unsubscribe();
      registry.onDatabaseChanges([createChange({ changeKeys: ['fox:fox-1'] })]);
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
    });
  });

  describe('availability', () => {
    it('holds fetches while change polling is unavailable and runs them when resumed', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      state.isChangePollingAvailable = false;

      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      registry.subscribeToFilterOptions(createCountQuery(), vi.fn());
      await flushPromises();
      expect(boardQueryFetcher.fetchBoardCount).not.toHaveBeenCalled();

      state.isChangePollingAvailable = true;
      registry.resumePendingFetches();
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
      expect(boardQueryFetcher.fetchFilterOptions).toHaveBeenCalledTimes(1);
    });

    it('fetches every open query again once all were invalidated, as after a polling outage', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      registry.subscribeToFilterOptions(createCountQuery(), vi.fn());
      await flushPromises();

      state.isChangePollingAvailable = false;
      registry.invalidateAllQueries();
      await flushPromises();
      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);

      state.isChangePollingAvailable = true;
      registry.resumePendingFetches();
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(2);
      expect(boardQueryFetcher.fetchFilterOptions).toHaveBeenCalledTimes(2);
    });
  });
});
