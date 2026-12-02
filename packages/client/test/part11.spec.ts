import { createEagleViewCache, getCachedEagleView } from '../src/eagle-views/eagle-view-cache';
import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstValueFrom, NEVER, of } from 'rxjs';
import { BoardQuery, emptyBoardResult, interestAckSchema } from '@herd/contract';
import {
  HerdApi,
  HerdSocket,
  HerdGraphQLError,
  EagleVersionSubscriptionSync,
  EagleViewsActions,
  initialEagleViewsState,
  eagleViewsFeature,
  EagleViewsState,
} from '../src';

const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['301'] },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 1,
};
afterEach(() => vi.useRealTimers());
describe('Part 11 transport contract and permanent recovery', () => {
  it.each([null, {}, { handle: 4, ids: 1 }, { handle: 'h', ids: -1 }, { handle: 'h', ids: 150001 }])(
    'rejects a malformed selection acknowledgement before opening a stream: %j',
    async (raw) => {
      const subscribe = vi.fn(() => NEVER);
      const socket: HerdSocket = {
        reconnected$: NEVER,
        state$: of('connected'),
        subscribe,
        execute: async <T>() => raw as T,
        dispose: async () => undefined,
      };
      const api = new HerdApi(socket);
      await expect(firstValueFrom(api.boardEvents('b', query))).rejects.toThrow();
      expect(subscribe).not.toHaveBeenCalled();
      api.dispose();
    },
  );
  it('rejects a valid snapshot with the wrong requested limit', async () => {
    const raw = { kind: 'snapshot', boardId: 'b', epoch: 'e', revision: 1, result: emptyBoardResult(5000) };
    const socket: HerdSocket = {
      reconnected$: NEVER,
      state$: of('connected'),
      subscribe: <T>() => of(raw as T),
      execute: async <T>() => ({ handle: 'h', ids: 1 }) as T,
      dispose: async () => undefined,
    };
    const api = new HerdApi(socket);
    expect(await firstValueFrom(api.boardEvents('b', query))).toMatchObject({
      kind: 'status',
      state: 'FAILED',
      reason: 'invalid_response',
    });
    api.dispose();
  });
  it.each(['INCOMPATIBLE_SCHEMA', 'BAD_USER_INPUT', 'ZOD'])(
    'halts permanent interest error %s, keeps cached data stale and resumes only after reset',
    async (code) => {
      vi.useFakeTimers();
      let cache: EagleViewsState = {
        ...initialEagleViewsState,
        ROW: createEagleViewCache({ '1': { token: 't', data: {}, stale: false } }),
      };
      const setInterest = vi.fn(async () => {
        if (code === 'ZOD') interestAckSchema.parse({ watched: -1 });
        throw new HerdGraphQLError('bad acknowledgement', [code]);
      });
      const fetchEagles = vi.fn(async () => ({
        views: [{ eagleId: '1', view: 'ROW' as const, token: 't', data: {} }],
        failedIds: [],
      }));
      const dispatch = vi.fn((action) => {
        cache = eagleViewsFeature.reducer(cache, action);
      });
      const sync = new EagleVersionSubscriptionSync({ updateVersionSubscriptions: setInterest, fetchEagles }, dispatch, { retryDelayMs: 10 });
      const wanted = new Map([['ROW' as const, new Set(['1'])]]);
      sync.update(wanted, cache);
      await vi.advanceTimersByTimeAsync(0);
      expect(getCachedEagleView(cache.ROW, '1').stale).toBe(true);
      sync.update(wanted, cache);
      await vi.advanceTimersByTimeAsync(60000);
      expect(setInterest).toHaveBeenCalledTimes(1);
      expect(fetchEagles).not.toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith(EagleViewsActions.allMarkedStale());
      sync.reset();
      sync.update(wanted, cache);
      await vi.advanceTimersByTimeAsync(0);
      expect(setInterest).toHaveBeenCalledTimes(2);
      sync.dispose();
    },
  );
});
