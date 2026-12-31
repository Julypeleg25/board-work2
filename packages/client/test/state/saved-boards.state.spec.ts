import '@angular/compiler';
import { boardQuerySchema, GroupOption } from '@herd/models';
import { getBoardCountQueryKey, getBoardQueryKey } from '@herd/utils';
import { toBoardCountQuery } from '../../src/state/saved-boards.state';
import type { Action } from '@ngrx/store';
import { describe, expect, it } from 'vitest';
import { BoardsActions, MAX_OPEN_BOARDS } from '../../src/state/boards.actions';
import {
  hasBadge,
  initialSavedBoardsState,
  savedBoardsFeature,
  SavedBoardsActions,
  selectCountSubscriptionRequests,
  selectPersistedBoards,
  selectSavedBoard,
  type SavedBoardsState,
} from '../../src/state/saved-boards.state';
import { createBoardQuery, createBoardResult } from '../helpers/test-data';

const query = createBoardQuery();
const regroupedQuery = createBoardQuery({ groupBy: [GroupOption.FANG] });
const filteredQuery = createBoardQuery({ filters: { fang: ['bite'] } });

const reduce = (
  actions: readonly Action[],
  state: SavedBoardsState = initialSavedBoardsState,
): SavedBoardsState => actions.reduce(savedBoardsFeature.reducer, state);

const opened = (boardId: string, boardQuery = query) =>
  BoardsActions.boardOpened({ boardId, rootLabel: `Label ${boardId}`, query: boardQuery });
const closed = (boardId: string) => BoardsActions.boardClosed({ boardId });
const boardResult = (boardId: string, total: number) =>
  BoardsActions.boardEventReceived({
    event: { boardId, result: createBoardResult({ total }) },
  });
const counted = (boardId: string, total: number) =>
  SavedBoardsActions.countEventReceived({ event: { boardId, total } });

describe('saved boards reducer', () => {
  it('saves an opened board as open, with the keys of its query', () => {
    expect(reduce([opened('b1')]).boards.b1).toEqual({
      boardId: 'b1',
      rootLabel: 'Label b1',
      query,
      boardQueryKey: getBoardQueryKey(boardQuerySchema.parse(query)),
      countQueryKey: getBoardCountQueryKey(boardQuerySchema.parse(query)),
      open: true,
      acknowledgedTotal: undefined,
      latestTotal: undefined,
    });
  });

  it('does not open more boards than the limit, counting only open ones', () => {
    const boardIds = Array.from({ length: MAX_OPEN_BOARDS }, (_, index) => `b${index}`);
    const fullState = reduce(boardIds.map((boardId) => opened(boardId)));

    expect(reduce([opened('extra')], fullState)).toBe(fullState);
    expect(reduce([closed('b0'), opened('extra')], fullState).boards.extra.open).toBe(true);
  });

  it('takes the total the user sees on an open board as acknowledged', () => {
    expect(reduce([opened('b1'), boardResult('b1', 7)]).boards.b1.acknowledgedTotal).toBe(7);
  });

  it('keeps a closed board, waiting for its count', () => {
    const state = reduce([opened('b1'), boardResult('b1', 7), closed('b1')]);

    expect(state.boards.b1).toMatchObject({
      open: false,
      acknowledgedTotal: 7,
      latestTotal: undefined,
      countRequestPending: true,
    });
    expect(reduce([closed('b1')], state)).toBe(state);
  });

  describe('counts of a closed board', () => {
    const closedState = reduce([opened('b1'), boardResult('b1', 7), closed('b1')]);

    it('stores the latest total and keeps the acknowledged one', () => {
      expect(reduce([counted('b1', 9)], closedState).boards.b1).toMatchObject({
        acknowledgedTotal: 7,
        latestTotal: 9,
        countRequestPending: false,
      });
    });

    it('takes the first total as acknowledged when the board never showed one', () => {
      const restoredState = reduce([
        SavedBoardsActions.restored({ boards: [{ boardId: 'b1', rootLabel: 'Label', query }] }),
        counted('b1', 4),
        counted('b1', 5),
      ]);

      expect(restoredState.boards.b1).toMatchObject({ acknowledgedTotal: 4, latestTotal: 5 });
    });

    it('stores a count failure and clears it when the stream restarts', () => {
      const failedState = reduce(
        [SavedBoardsActions.countStreamFailed({ boardId: 'b1', message: 'failed' })],
        closedState,
      );

      expect(failedState.boards.b1).toMatchObject({ countRequestPending: false, countError: 'failed' });
      expect(
        reduce([SavedBoardsActions.countStreamStarted({ boardId: 'b1' })], failedState).boards.b1,
      ).toMatchObject({ countRequestPending: true, countError: undefined });
    });

    it('keeps the acknowledged total when the board is reopened with the same count query', () => {
      const reopenedState = reduce([counted('b1', 9), opened('b1', regroupedQuery)], closedState);

      expect(reopenedState.boards.b1).toMatchObject({
        open: true,
        acknowledgedTotal: 7,
        latestTotal: undefined,
      });
    });

    it('forgets the acknowledged total when the board is reopened with different filters', () => {
      expect(reduce([opened('b1', filteredQuery)], closedState).boards.b1.acknowledgedTotal).toBeUndefined();
    });
  });

  describe('changing the query', () => {
    const state = reduce([opened('b1'), boardResult('b1', 7)]);
    const changed = (boardQuery: typeof query) =>
      BoardsActions.boardQueryChanged({ boardId: 'b1', query: boardQuery });

    it('keeps the totals when only grouping or sort changed, because the count is the same', () => {
      expect(reduce([changed(regroupedQuery)], state).boards.b1).toMatchObject({
        query: regroupedQuery,
        boardQueryKey: getBoardQueryKey(boardQuerySchema.parse(regroupedQuery)),
        acknowledgedTotal: 7,
      });
    });

    it('forgets the totals when selection or filters changed', () => {
      expect(reduce([changed(filteredQuery)], state).boards.b1).toMatchObject({
        query: filteredQuery,
        acknowledgedTotal: undefined,
        latestTotal: undefined,
      });
    });

    it('changes nothing for an equal query or an unknown board', () => {
      expect(reduce([changed(createBoardQuery({ filters: { fang: [] } }))], state)).toBe(state);
      expect(reduce([BoardsActions.boardQueryChanged({ boardId: 'nope', query })], state)).toBe(state);
    });
  });

  it('restores persisted boards as closed boards that wait for their count', () => {
    const state = reduce([
      SavedBoardsActions.restored({
        boards: [{ boardId: 'b1', rootLabel: 'Label', query, acknowledgedTotal: 3 }],
      }),
    ]);

    expect(state.boards.b1).toEqual({
      boardId: 'b1',
      rootLabel: 'Label',
      query,
      acknowledgedTotal: 3,
      boardQueryKey: getBoardQueryKey(boardQuerySchema.parse(query)),
      countQueryKey: getBoardCountQueryKey(boardQuerySchema.parse(query)),
      open: false,
      countRequestPending: true,
    });
  });

  it('removes a deleted board and ignores unknown boards', () => {
    const state = reduce([opened('b1')]);

    expect(reduce([SavedBoardsActions.boardDeleted({ boardId: 'b1' })], state).boards).toEqual({});
    expect(reduce([SavedBoardsActions.boardDeleted({ boardId: 'nope' })], state)).toBe(state);
  });
});

describe('hasBadge', () => {
  const closedBoard = reduce([opened('b1'), boardResult('b1', 7), closed('b1')]);
  const boardAfter = (...actions: Action[]) => reduce(actions, closedBoard).boards.b1;

  it('shows a badge on a closed board whose total changed since the user last saw it', () => {
    expect(hasBadge(boardAfter(counted('b1', 9)))).toBe(true);
  });

  it('shows no badge when the total is unchanged or not known yet', () => {
    expect(hasBadge(boardAfter(counted('b1', 7)))).toBe(false);
    expect(hasBadge(boardAfter())).toBe(false);
    expect(hasBadge(undefined)).toBe(false);
  });

  it('shows no badge on an open board', () => {
    expect(hasBadge(boardAfter(counted('b1', 9), opened('b1')))).toBe(false);
  });
});

describe('saved boards selectors', () => {
  const rootState = (savedBoards: SavedBoardsState) => ({ savedBoards });

  it('selects one saved board by id', () => {
    expect(selectSavedBoard('b1')(rootState(reduce([opened('b1')])))?.boardId).toBe('b1');
  });

  it('requests a count subscription for closed boards only, without grouping and sort', () => {
    const state = rootState(reduce([opened('b1', regroupedQuery), opened('b2'), closed('b1')]));

    expect(selectCountSubscriptionRequests(state)).toEqual([
      {
        key: 'b1',
        boardId: 'b1',
        query: toBoardCountQuery(regroupedQuery),
        queryKey: getBoardCountQueryKey(boardQuerySchema.parse(regroupedQuery)),
      },
    ]);
  });

  it('keeps the same count requests when a count arrives, so streams are not reopened', () => {
    const state = rootState(reduce([opened('b1'), closed('b1')]));
    const requests = selectCountSubscriptionRequests(state);

    expect(selectCountSubscriptionRequests(rootState(reduce([counted('b1', 3)], state.savedBoards)))).toBe(
      requests,
    );
  });

  it('persists the identity, query and acknowledged total of every board, and nothing else', () => {
    const state = rootState(
      reduce([opened('b1'), boardResult('b1', 7), opened('b2'), closed('b1'), counted('b1', 9)]),
    );

    expect(selectPersistedBoards(state)).toEqual([
      { boardId: 'b1', rootLabel: 'Label b1', query, acknowledgedTotal: 7 },
      { boardId: 'b2', rootLabel: 'Label b2', query },
    ]);
  });
});
