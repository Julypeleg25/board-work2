import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardQueryFetcher } from '../../../src/board/query/board-query-fetcher';
import type { ExpandedPresetSelection } from '../../../src/board/query/board-query.types';
import { SharedBoardSelections } from '../../../src/board/shared-queries/shared-board-selections';
import { SharedQueryRegistry } from '../../../src/board/shared-queries/shared-query-registry';
import {
  countFilterOptions,
  countSelectionValues,
  serializeQuery,
} from '../../../src/board/shared-queries/shared-query-registry.utils';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import type { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';
import { flushPromises } from '../../helpers/mock-database';
import {
  createBoardQuery,
  createChange,
  createCountQuery,
  createNotification,
} from '../../helpers/test-data';

const EMPTY_FILTER_OPTIONS = {
  otters: [],
  fangs: [],
  tangles: [],
  tangleReasons: [],
  wolves: [],
  hawks: [],
  boars: [],
};
const EMPTY_BOARD_RESULT = {
  total: 0,
  limit: 10_000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: [],
  groups: {},
};

const createRegistry = () => {
  const state = {
    isChangePollingAvailable: true,
    boardCount: 2,
    countExpandedPresetSelection: undefined as ExpandedPresetSelection | undefined,
  };
  const boardQueryFetcher = {
    fetchBoardResult: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: EMPTY_BOARD_RESULT,
    })),
    fetchBoardCount: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: state.boardCount,
      expandedPresetSelection: state.countExpandedPresetSelection,
    })),
    fetchFilterOptions: vi.fn(async (_query: unknown, _signal: AbortSignal) => ({
      queryResult: EMPTY_FILTER_OPTIONS,
    })),
  };
  const databaseChangeMonitor = {
    isChangePollingAvailable: () => state.isChangePollingAvailable,
    getLatestChangeLsn: () => '0/A',
  };
  const sharedBoardSelections = new SharedBoardSelections();
  const shutdownController = new AbortController();
  const registry = new SharedQueryRegistry(
    boardQueryFetcher as unknown as BoardQueryFetcher,
    databaseChangeMonitor as unknown as DatabaseChangeMonitor,
    sharedBoardSelections,
    shutdownController.signal,
  );

  return { registry, boardQueryFetcher, sharedBoardSelections, shutdownController, state };
};

describe('shared query registry utils', () => {
  it('counts the ids of a selection across its id lists, ignoring the campaign id', () => {
    expect(countSelectionValues({ foxIds: ['a', 'b'], wolfIds: ['c'], campaignId: 4 })).toBe(3);
    expect(countSelectionValues({})).toBe(0);
  });

  it('counts the options of all filters together', () => {
    expect(countFilterOptions(EMPTY_FILTER_OPTIONS)).toBe(0);
    expect(countFilterOptions({ ...EMPTY_FILTER_OPTIONS, fangs: ['bite', 'claw'], tangles: ['knot'] })).toBe(
      3,
    );
  });

  it('serializes a query independently of key order, with the selection replaced by its hash', () => {
    const query = createCountQuery({ filters: { fang: ['bite'], clan: 'north' } });
    const reordered = {
      filters: { clan: 'north', fang: ['bite'] },
      selection: {},
      herdEnvironment: query.herdEnvironment,
    };

    expect(serializeQuery(query, 'hash')).toBe(serializeQuery(reordered, 'hash'));
    expect(serializeQuery(query, 'hash')).not.toBe(serializeQuery(query, 'other-hash'));
    expect(serializeQuery(query, 'hash')).toContain('"selection":"hash"');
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
      });
    });

    it('retains one shared selection for all queries on it and releases it with the last query', () => {
      const { registry, sharedBoardSelections } = createRegistry();

      const unsubscribeFromCount = registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      const unsubscribeFromBoard = registry.subscribeToBoardResults(createBoardQuery(), vi.fn());
      expect(sharedBoardSelections.selectionCount).toBe(1);

      unsubscribeFromCount();
      expect(sharedBoardSelections.selectionCount).toBe(1);

      unsubscribeFromBoard();
      expect(sharedBoardSelections.selectionCount).toBe(0);
      expect(registry.getQueryAndListenerCounts().board.queryCount).toBe(0);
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

      registry.notifyAffectedQueries(
        createNotification([createChange({ changeKeys: ['eagle:101', 'fox:f1'] })]),
      );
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

      registry.notifyAffectedQueries(
        createNotification([
          createChange({
            kind: CHANGE_KIND.SOURCE_ROW,
            changeKeys: ['options:*'],
            queryImpact: QUERY_IMPACT.FILTER_OPTIONS,
            sourceTable: 'otter',
          }),
        ]),
      );
      await flushPromises();

      expect(boardQueryFetcher.fetchFilterOptions).toHaveBeenCalledTimes(2);
      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
    });

    it('follows the ids a preset expands to, so a change to one of them refetches the query', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      state.countExpandedPresetSelection = { foxIds: ['f9'], owlIds: [], boarIds: [] };
      registry.subscribeToBoardCount(createCountQuery({ selection: { presetIds: ['p1'] } }), vi.fn());
      await flushPromises();
      const fetchCountAfterSetup = boardQueryFetcher.fetchBoardCount.mock.calls.length;

      registry.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f9'] })]));
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount.mock.calls.length).toBe(fetchCountAfterSetup + 1);
    });

    it('stops notifying a query after its last listener left', async () => {
      const { registry, boardQueryFetcher } = createRegistry();
      const unsubscribe = registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      await flushPromises();

      unsubscribe();
      registry.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:fox-1'] })]));
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
    });
  });

  describe('availability and shutdown', () => {
    it('holds fetches while change polling is unavailable and runs them when resumed', async () => {
      const { registry, boardQueryFetcher, state } = createRegistry();
      state.isChangePollingAvailable = false;

      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      registry.subscribeToFilterOptions(createCountQuery(), vi.fn());
      await flushPromises();
      expect(boardQueryFetcher.fetchBoardCount).not.toHaveBeenCalled();

      state.isChangePollingAvailable = true;
      registry.resumePendingQueryFetches();
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).toHaveBeenCalledTimes(1);
      expect(boardQueryFetcher.fetchFilterOptions).toHaveBeenCalledTimes(1);
    });

    it('does not start fetches once shutdown has begun', async () => {
      const { registry, boardQueryFetcher, shutdownController } = createRegistry();
      shutdownController.abort();

      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      registry.resumePendingQueryFetches();
      await flushPromises();

      expect(boardQueryFetcher.fetchBoardCount).not.toHaveBeenCalled();
    });

    it('disposes every query on shutdown and cancels their in-flight fetches', () => {
      const { registry, boardQueryFetcher, sharedBoardSelections } = createRegistry();
      boardQueryFetcher.fetchBoardCount.mockReturnValue(new Promise(() => undefined));
      registry.subscribeToBoardCount(createCountQuery(), vi.fn());
      registry.subscribeToBoardResults(createBoardQuery(), vi.fn());

      registry.disposeAllQueries();

      expect(boardQueryFetcher.fetchBoardCount.mock.calls[0][1].aborted).toBe(true);
      expect(registry.getQueryAndListenerCounts()).toEqual({
        board: { queryCount: 0, listenerCount: 0 },
        count: { queryCount: 0, listenerCount: 0 },
        filter_options: { queryCount: 0, listenerCount: 0 },
      });
      expect(sharedBoardSelections.selectionCount).toBe(0);
    });
  });
});
