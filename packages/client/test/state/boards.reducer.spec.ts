import '@angular/compiler';
import { boardQuerySchema, GroupOption } from '@herd/models';
import { getBoardQueryKey, getBoardFilterOptionsQueryKey } from '@herd/utils';
import type { Action } from '@ngrx/store';
import { describe, expect, it } from 'vitest';
import { BoardsActions, MAX_OPEN_BOARDS } from '../../src/state/boards.actions';
import { boardsFeature, initialBoardsState, type BoardsState } from '../../src/state/boards.reducer';
import {
  selectBoard,
  selectBoardRows,
  selectBoardSubscriptionRequests,
} from '../../src/state/boards.selectors';
import { SavedBoardsActions } from '../../src/state/saved-boards.state';
import { createBoardGroup, createBoardQuery, createBoardResult } from '../helpers/test-data';

const query = createBoardQuery();
const groupedQuery = createBoardQuery({ groupBy: [GroupOption.FANG] });
const groupedResult = createBoardResult({
  total: 1,
  eagleIds: ['101'],
  rootGroupIds: ['bite'],
  groups: { bite: createBoardGroup({ id: 'bite', eagleCount: 1, fullEagleCount: 1, eagleIds: ['101'] }) },
});

const reduce = (actions: readonly Action[], state: BoardsState = initialBoardsState): BoardsState =>
  actions.reduce(boardsFeature.reducer, state);

const opened = (boardId: string, boardQuery = query) =>
  BoardsActions.boardOpened({ boardId, rootLabel: `Label ${boardId}`, query: boardQuery });
const received = (boardId: string, result = groupedResult) =>
  BoardsActions.boardEventReceived({ event: { boardId, result } });

describe('boards reducer', () => {
  describe('opening and closing', () => {
    it('opens a board as pending, with the keys of its query', () => {
      expect(reduce([opened('b1')]).boards.b1).toEqual({
        boardId: 'b1',
        rootLabel: 'Label b1',
        query,
        queryKey: getBoardQueryKey(boardQuerySchema.parse(query)),
        filterOptionsQueryKey: getBoardFilterOptionsQueryKey(query),
        requestPending: true,
        expandedGroupIds: [],
      });
    });

    it('ignores opening a board that is already open', () => {
      const state = reduce([opened('b1'), received('b1')]);

      expect(reduce([opened('b1', groupedQuery)], state)).toBe(state);
    });

    it('does not open more boards than the limit', () => {
      const boardIds = Array.from({ length: MAX_OPEN_BOARDS + 1 }, (_, index) => `b${index}`);

      const state = reduce(boardIds.map((boardId) => opened(boardId)));

      expect(Object.keys(state.boards)).toEqual(boardIds.slice(0, MAX_OPEN_BOARDS));
    });

    it('removes a board when it is closed or deleted, and ignores unknown boards', () => {
      const state = reduce([opened('b1'), opened('b2')]);

      expect(Object.keys(reduce([BoardsActions.boardClosed({ boardId: 'b1' })], state).boards)).toEqual([
        'b2',
      ]);
      expect(Object.keys(reduce([SavedBoardsActions.boardDeleted({ boardId: 'b2' })], state).boards)).toEqual(
        ['b1'],
      );
      expect(reduce([BoardsActions.boardClosed({ boardId: 'nope' })], state)).toBe(state);
    });
  });

  describe('results', () => {
    it('stores a received result and clears pending and error', () => {
      const state = reduce([
        opened('b1'),
        BoardsActions.boardStreamFailed({ boardId: 'b1', message: 'failed' }),
        received('b1'),
      ]);

      expect(state.boards.b1).toMatchObject({
        result: groupedResult,
        requestPending: false,
        error: undefined,
      });
    });

    it('ignores a result for a board that is not open', () => {
      const state = reduce([opened('b1')]);

      expect(reduce([received('b2')], state)).toBe(state);
    });

    it('marks the board pending again when its stream restarts, keeping the shown result', () => {
      const state = reduce([
        opened('b1'),
        received('b1'),
        BoardsActions.boardStreamStarted({ boardId: 'b1' }),
      ]);

      expect(state.boards.b1).toMatchObject({ result: groupedResult, requestPending: true });
    });

    it('stores a stream failure as an error and stops being pending', () => {
      const state = reduce([
        opened('b1'),
        BoardsActions.boardStreamFailed({ boardId: 'b1', message: 'failed' }),
      ]);

      expect(state.boards.b1).toMatchObject({ requestPending: false, error: 'failed' });
    });
  });

  describe('changing the query', () => {
    it('drops the old result, error and expanded groups, and waits for the new result', () => {
      const state = reduce([
        opened('b1', groupedQuery),
        received('b1'),
        BoardsActions.groupToggled({ boardId: 'b1', groupId: 'bite' }),
        BoardsActions.boardQueryChanged({ boardId: 'b1', query }),
      ]);

      expect(state.boards.b1).toMatchObject({
        query,
        queryKey: getBoardQueryKey(boardQuerySchema.parse(query)),
        result: undefined,
        requestPending: true,
        expandedGroupIds: [],
      });
    });

    it('changes nothing when the new query is equal to the current one', () => {
      const state = reduce([opened('b1'), received('b1')]);
      const equalQuery = createBoardQuery({
        selection: { foxIds: ['fox-1', 'fox-1'] },
        filters: { fang: [] },
      });

      expect(reduce([BoardsActions.boardQueryChanged({ boardId: 'b1', query: equalQuery })], state)).toBe(
        state,
      );
    });
  });

  describe('expanding groups', () => {
    const state = reduce([opened('b1', groupedQuery), received('b1')]);

    it('expands a collapsed group and collapses an expanded one', () => {
      const toggled = BoardsActions.groupToggled({ boardId: 'b1', groupId: 'bite' });

      expect(reduce([toggled], state).boards.b1.expandedGroupIds).toEqual(['bite']);
      expect(reduce([toggled, toggled], state).boards.b1.expandedGroupIds).toEqual([]);
    });

    it('ignores a group that is not in the result', () => {
      expect(reduce([BoardsActions.groupToggled({ boardId: 'b1', groupId: 'nope' })], state)).toBe(state);
    });

    it('keeps groups expanded across results, and forgets groups that disappeared', () => {
      const resultWithoutGroup = createBoardResult({ eagleIds: ['101'] });
      const expandedState = reduce([BoardsActions.groupToggled({ boardId: 'b1', groupId: 'bite' })], state);

      expect(reduce([received('b1')], expandedState).boards.b1.expandedGroupIds).toEqual(['bite']);
      expect(reduce([received('b1', resultWithoutGroup)], expandedState).boards.b1.expandedGroupIds).toEqual(
        [],
      );
    });
  });
});

describe('boards selectors', () => {
  const rootState = (boardsState: BoardsState) => ({ boards: boardsState });

  it('selects one board by id', () => {
    const state = rootState(reduce([opened('b1')]));

    expect(selectBoard('b1')(state)?.boardId).toBe('b1');
    expect(selectBoard('b2')(state)).toBeUndefined();
  });

  it('selects the visible rows of a board, and no rows before its result arrived', () => {
    const pendingState = rootState(reduce([opened('b1', groupedQuery)]));
    const expandedState = rootState(
      reduce(
        [received('b1'), BoardsActions.groupToggled({ boardId: 'b1', groupId: 'bite' })],
        pendingState.boards,
      ),
    );

    expect(selectBoardRows('b1')(pendingState)).toEqual([]);
    expect(selectBoardRows('b1')(expandedState).map((row) => row.kind)).toEqual(['group', 'eagle']);
  });

  it('returns the same rows while only another board changes', () => {
    const state = rootState(reduce([opened('b1'), received('b1'), opened('b2')]));
    const rows = selectBoardRows('b1')(state);

    expect(selectBoardRows('b1')(rootState(reduce([received('b2')], state.boards)))).toBe(rows);
  });

  it('requests one subscription per open board', () => {
    const state = rootState(reduce([opened('b1'), opened('b2', groupedQuery)]));

    expect(selectBoardSubscriptionRequests(state)).toEqual([
      { key: 'b1', boardId: 'b1', query, queryKey: getBoardQueryKey(boardQuerySchema.parse(query)) },
      {
        key: 'b2',
        boardId: 'b2',
        query: groupedQuery,
        queryKey: getBoardQueryKey(boardQuerySchema.parse(groupedQuery)),
      },
    ]);
  });

  it('keeps the same requests when a result arrives, so streams are not reopened', () => {
    const state = rootState(reduce([opened('b1')]));
    const requests = selectBoardSubscriptionRequests(state);

    expect(selectBoardSubscriptionRequests(rootState(reduce([received('b1')], state.boards)))).toBe(requests);
    expect(
      selectBoardSubscriptionRequests(
        rootState(
          reduce([BoardsActions.boardQueryChanged({ boardId: 'b1', query: groupedQuery })], state.boards),
        ),
      ),
    ).not.toBe(requests);
  });
});
