import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_QUERY_KIND } from '../../../src/board/query/board-query.constants';
import { QueryChangeNotifier } from '../../../src/board/shared-queries/query-change-notifier';
import { SharedQuery } from '../../../src/board/shared-queries/shared-query';
import type { SharedQueryFetchResult } from '../../../src/board/shared-queries/shared-query.types';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../../src/common/fetch-retry.constants';
import { flushPromises } from '../../helpers/flush-promises';
import { createChange } from '../../helpers/test-data';
import type { PendingFetch } from '../../helpers/pending-fetch';

interface PendingQueryFetch extends PendingFetch<SharedQueryFetchResult<string>> {
  readonly signal: AbortSignal;
}

const fetched = (
  queryResult: string,
  dependencyKeys: readonly string[] = [],
): SharedQueryFetchResult<string> => ({ queryResult, dependencyKeys });

const createSharedQuery = () => {
  const pendingFetches: PendingQueryFetch[] = [];
  const onDisposed = vi.fn();
  const queryChangeNotifier = new QueryChangeNotifier();
  const updateDependencyKeys = vi.spyOn(queryChangeNotifier, 'updateDependencyKeys');
  const state = { isQueryFetchAllowed: true };
  const sharedQuery = new SharedQuery<string>(
    {
      queryKind: BOARD_QUERY_KIND.COUNT,
      queryKey: 'query-key',
      queryDependencies: {
        eagleBoardRowColumns: new Set(),
        selectedLabelKeys: new Set(),
        isFilterOptionsQuery: false,
      },
      initialDependencyKeys: ['preset:p1'],
      fetchQueryResult: (signal) =>
        new Promise((resolve, reject) => pendingFetches.push({ signal, resolve, reject })),
      onDisposed,
    },
    {
      queryChangeNotifier,
      getIsQueryFetchAllowed: () => state.isQueryFetchAllowed,
    },
  );

  return { sharedQuery, pendingFetches, onDisposed, queryChangeNotifier, updateDependencyKeys, state };
};

describe('SharedQuery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Logger.overrideLogger(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('first fetch', () => {
    it('fetches once for the first listener and delivers the result', async () => {
      const { sharedQuery, pendingFetches } = createSharedQuery();
      const listener = vi.fn();

      sharedQuery.addResultListener(listener);
      expect(pendingFetches).toHaveLength(1);

      pendingFetches[0].resolve(fetched('result'));
      await flushPromises();

      expect(listener).toHaveBeenCalledExactlyOnceWith('result');
      expect(pendingFetches).toHaveLength(1);
    });

    it('shares one in-flight fetch between listeners that arrive together', async () => {
      const { sharedQuery, pendingFetches } = createSharedQuery();
      const firstListener = vi.fn();
      const secondListener = vi.fn();

      sharedQuery.addResultListener(firstListener);
      sharedQuery.addResultListener(secondListener);
      pendingFetches[0].resolve(fetched('result'));
      await flushPromises();

      expect(pendingFetches).toHaveLength(1);
      expect(firstListener).toHaveBeenCalledWith('result');
      expect(secondListener).toHaveBeenCalledWith('result');
      expect(sharedQuery.getResultListenerCount()).toBe(2);
    });

    it('gives a later listener the latest result immediately, without fetching again', async () => {
      const { sharedQuery, pendingFetches } = createSharedQuery();
      sharedQuery.addResultListener(vi.fn());
      pendingFetches[0].resolve(fetched('result'));
      await flushPromises();
      const lateListener = vi.fn();

      sharedQuery.addResultListener(lateListener);

      expect(lateListener).toHaveBeenCalledExactlyOnceWith('result');
      expect(pendingFetches).toHaveLength(1);
    });

    it('waits while fetching is not allowed and fetches when resumed', () => {
      const { sharedQuery, pendingFetches, state } = createSharedQuery();
      state.isQueryFetchAllowed = false;

      sharedQuery.addResultListener(vi.fn());
      sharedQuery.resumePendingFetch();
      expect(pendingFetches).toHaveLength(0);

      state.isQueryFetchAllowed = true;
      sharedQuery.resumePendingFetch();
      expect(pendingFetches).toHaveLength(1);
    });
  });

  describe('invalidation', () => {
    const createFetchedQuery = async () => {
      const context = createSharedQuery();
      const listener = vi.fn();
      context.sharedQuery.addResultListener(listener);
      context.pendingFetches[0].resolve(fetched('first'));
      await flushPromises();
      listener.mockClear();

      return { ...context, listener };
    };

    it('fetches again and delivers the changed result', async () => {
      const { sharedQuery, pendingFetches, listener } = await createFetchedQuery();

      sharedQuery.invalidate();
      expect(pendingFetches).toHaveLength(2);

      pendingFetches[1].resolve(fetched('second'));
      await flushPromises();

      expect(listener).toHaveBeenCalledExactlyOnceWith('second');
      expect(pendingFetches).toHaveLength(2);
    });

    it('does not deliver a result that is equal to the previous one', async () => {
      const { sharedQuery, pendingFetches, listener } = await createFetchedQuery();

      sharedQuery.invalidate();
      pendingFetches[1].resolve(fetched('first'));
      await flushPromises();

      expect(listener).not.toHaveBeenCalled();
    });

    it('keeps one fetch in flight and fetches once more for a change that arrived during it', async () => {
      const { sharedQuery, pendingFetches, listener } = await createFetchedQuery();

      sharedQuery.invalidate();
      sharedQuery.invalidate();
      sharedQuery.invalidate();
      expect(pendingFetches).toHaveLength(2);

      pendingFetches[1].resolve(fetched('second'));
      await flushPromises();

      expect(pendingFetches).toHaveLength(3);

      pendingFetches[2].resolve(fetched('third'));
      await flushPromises();

      expect(listener.mock.calls).toEqual([['second'], ['third']]);
      expect(pendingFetches).toHaveLength(3);
    });

    it('stays invalidated while fetching is not allowed and fetches when resumed', async () => {
      const { sharedQuery, pendingFetches, state } = await createFetchedQuery();
      state.isQueryFetchAllowed = false;

      sharedQuery.invalidate();
      expect(pendingFetches).toHaveLength(1);

      state.isQueryFetchAllowed = true;
      sharedQuery.resumePendingFetch();
      expect(pendingFetches).toHaveLength(2);
    });
  });

  describe('dependency keys from the fetch', () => {
    it('passes them to the notifier and does not refetch when nothing new was added', async () => {
      const { sharedQuery, pendingFetches, updateDependencyKeys } = createSharedQuery();
      sharedQuery.addResultListener(vi.fn());

      pendingFetches[0].resolve(fetched('result', ['preset:p1']));
      await flushPromises();

      expect(updateDependencyKeys).toHaveBeenCalledWith(sharedQuery, ['preset:p1']);
      expect(pendingFetches).toHaveLength(1);
    });

    it('fetches again when new keys were added and a change was reported during the fetch', async () => {
      const { sharedQuery, pendingFetches, queryChangeNotifier } = createSharedQuery();
      const listener = vi.fn();
      sharedQuery.addResultListener(listener);

      queryChangeNotifier.notifyImpactedQueries([createChange()]);
      pendingFetches[0].resolve(fetched('result', ['preset:p1', 'fox:f2']));
      await flushPromises();

      expect(listener).toHaveBeenCalledWith('result');
      expect(pendingFetches).toHaveLength(2);

      pendingFetches[1].resolve(fetched('result', ['preset:p1', 'fox:f2']));
      await flushPromises();

      expect(pendingFetches).toHaveLength(2);
    });

    it('does not refetch when new keys were added and no change was reported during the fetch', async () => {
      const { sharedQuery, pendingFetches } = createSharedQuery();
      sharedQuery.addResultListener(vi.fn());

      pendingFetches[0].resolve(fetched('result', ['preset:p1', 'fox:f2']));
      await flushPromises();

      expect(pendingFetches).toHaveLength(1);
    });

    it('does not refetch for a change reported during the fetch when no new keys were added', async () => {
      const { sharedQuery, pendingFetches, queryChangeNotifier } = createSharedQuery();
      sharedQuery.addResultListener(vi.fn());

      queryChangeNotifier.notifyImpactedQueries([createChange()]);
      pendingFetches[0].resolve(fetched('result', ['preset:p1']));
      await flushPromises();

      expect(pendingFetches).toHaveLength(1);
    });
  });

  describe('failed fetch', () => {
    it('retries after the retry delay, and not before', async () => {
      const { sharedQuery, pendingFetches } = createSharedQuery();
      const warn = vi.spyOn(Logger.prototype, 'warn');
      const listener = vi.fn();
      sharedQuery.addResultListener(listener);

      pendingFetches[0].reject(new Error('connection lost'));
      await flushPromises();

      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: 'Shared query fetch failed' }));
      sharedQuery.invalidate();
      vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS - 1);
      expect(pendingFetches).toHaveLength(1);

      vi.advanceTimersByTime(1);
      expect(pendingFetches).toHaveLength(2);

      pendingFetches[1].resolve(fetched('result'));
      await flushPromises();
      expect(listener).toHaveBeenCalledExactlyOnceWith('result');
    });

    it('does not schedule a retry when fetching stopped being allowed, and resumes later', async () => {
      const { sharedQuery, pendingFetches, state } = createSharedQuery();
      const warn = vi.spyOn(Logger.prototype, 'warn');
      sharedQuery.addResultListener(vi.fn());

      state.isQueryFetchAllowed = false;
      pendingFetches[0].reject(new Error('cancelled by outage'));
      await flushPromises();
      vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

      expect(warn).not.toHaveBeenCalled();
      expect(pendingFetches).toHaveLength(1);

      state.isQueryFetchAllowed = true;
      sharedQuery.resumePendingFetch();
      expect(pendingFetches).toHaveLength(2);
    });
  });

  describe('disposal', () => {
    it('ignores a result that arrives after the last listener left', async () => {
      const { sharedQuery, pendingFetches, updateDependencyKeys } = createSharedQuery();
      const listener = vi.fn();
      const removeListener = sharedQuery.addResultListener(listener);

      removeListener();
      pendingFetches[0].resolve(fetched('result', ['preset:p2']));
      await flushPromises();

      expect(listener).not.toHaveBeenCalled();
      expect(updateDependencyKeys).not.toHaveBeenCalled();
    });

    it('stays alive while another listener remains', () => {
      const { sharedQuery, onDisposed } = createSharedQuery();
      const removeFirstListener = sharedQuery.addResultListener(vi.fn());
      sharedQuery.addResultListener(vi.fn());

      removeFirstListener();

      expect(onDisposed).not.toHaveBeenCalled();
      expect(sharedQuery.getResultListenerCount()).toBe(1);
    });

    it('disposes and cancels the in-flight fetch when the last listener leaves', async () => {
      const { sharedQuery, pendingFetches, onDisposed } = createSharedQuery();
      const warn = vi.spyOn(Logger.prototype, 'warn');
      const removeListener = sharedQuery.addResultListener(vi.fn());

      removeListener();

      expect(onDisposed).toHaveBeenCalledTimes(1);
      expect(pendingFetches[0].signal.aborted).toBe(true);

      pendingFetches[0].reject(new Error('cancelled'));
      await flushPromises();
      vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

      expect(warn).not.toHaveBeenCalled();
      expect(pendingFetches).toHaveLength(1);
    });

    it('cancels a waiting retry and never fetches again after the last listener left', async () => {
      const { sharedQuery, pendingFetches } = createSharedQuery();
      const removeListener = sharedQuery.addResultListener(vi.fn());
      pendingFetches[0].reject(new Error('connection lost'));
      await flushPromises();

      removeListener();
      vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);
      sharedQuery.invalidate();
      sharedQuery.resumePendingFetch();

      expect(pendingFetches).toHaveLength(1);
    });
  });
});
