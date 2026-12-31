import '@angular/compiler';
import { type BoardFilterOptions } from '@herd/models';
import { getBoardFilterOptionsQueryKey } from '@herd/utils';
import type { Action } from '@ngrx/store';
import { describe, expect, it } from 'vitest';
import {
  filterOptionsFeature,
  filterOptionsPanelsFeature,
  FilterOptionsActions,
  FilterOptionsPanelActions,
  selectBoardFilterOptions,
  selectFilterOptionsRequests,
  type FilterOptionsRequest,
  type FilterOptionsPanelsState,
  type FilterOptionsState,
} from '../../src/filter-options/filter-options.state';
import { BoardsActions } from '../../src/state/boards.actions';
import { boardsFeature, initialBoardsState } from '../../src/state/boards.reducer';
import { SavedBoardsActions } from '../../src/state/saved-boards.state';
import { createBoardQuery } from '../helpers/test-data';

const options: BoardFilterOptions = {
  otters: [{ id: 'o1', name: 'River' }],
  fangs: ['bite'],
  tangles: [],
  tangleReasons: [],
  wolves: [],
  hawks: [],
  boars: [],
};

describe('filter options reducer', () => {
  const reduce = (actions: readonly Action[], state: FilterOptionsState = {}): FilterOptionsState =>
    actions.reduce(filterOptionsFeature.reducer, state);
  const requested = FilterOptionsActions.requested({ selectionKey: 'k1' });
  const loaded = FilterOptionsActions.loaded({ selectionKey: 'k1', options });
  const failed = FilterOptionsActions.failed({ selectionKey: 'k1', reason: 'no access' });

  it('is loading from the request until the options arrive', () => {
    expect(reduce([requested])).toEqual({ k1: { state: 'LOADING' } });
    expect(reduce([requested, loaded])).toEqual({ k1: { options, state: 'READY' } });
  });

  it('stores a failure with its reason', () => {
    expect(reduce([requested, failed])).toEqual({ k1: { state: 'FAILED', reason: 'no access' } });
  });

  it('keeps showing loaded options while they are requested again or the request fails', () => {
    const state = reduce([requested, loaded]);

    expect(reduce([requested], state)).toBe(state);
    expect(reduce([failed], state)).toBe(state);
  });

  it('replaces loaded options with newer ones', () => {
    const newerOptions = { ...options, fangs: ['bite', 'claw'] };

    expect(
      reduce([loaded, FilterOptionsActions.loaded({ selectionKey: 'k1', options: newerOptions })]).k1.options,
    ).toBe(newerOptions);
  });

  it('forgets released options and keeps the others', () => {
    const state = reduce([loaded, FilterOptionsActions.loaded({ selectionKey: 'k2', options })]);

    expect(Object.keys(reduce([FilterOptionsActions.released({ selectionKey: 'k1' })], state))).toEqual([
      'k2',
    ]);
  });
});

describe('filter options panels reducer', () => {
  const reduce = (
    actions: readonly Action[],
    state: FilterOptionsPanelsState = {},
  ): FilterOptionsPanelsState => actions.reduce(filterOptionsPanelsFeature.reducer, state);
  const opened = (boardId: string) => FilterOptionsPanelActions.opened({ boardId });

  it('remembers which boards have their filter panel open', () => {
    const state = reduce([opened('b1'), opened('b2')]);

    expect(state).toEqual({ b1: true, b2: true });
    expect(reduce([opened('b1')], state)).toBe(state);
  });

  it('closes the panel when it is closed, or when its board is closed or deleted', () => {
    const state = reduce([opened('b1'), opened('b2'), opened('b3')]);

    expect(
      reduce(
        [
          FilterOptionsPanelActions.closed({ boardId: 'b1' }),
          BoardsActions.boardClosed({ boardId: 'b2' }),
          SavedBoardsActions.boardDeleted({ boardId: 'b3' }),
        ],
        state,
      ),
    ).toEqual({});
    expect(reduce([FilterOptionsPanelActions.closed({ boardId: 'nope' })], state)).toBe(state);
  });
});

describe('filter options selectors', () => {
  const query = createBoardQuery();
  const filteredQuery = createBoardQuery({ filters: { fang: ['bite'] } });
  const otherSelectionQuery = createBoardQuery({ selection: { foxIds: ['fox-2'] } });
  const selectionKey = getBoardFilterOptionsQueryKey(query);

  const createState = (
    boardQueries: Record<string, typeof query>,
    openPanelBoardIds: string[],
    filterOptions: FilterOptionsState = {},
  ) => ({
    boards: Object.entries(boardQueries)
      .map(([boardId, boardQuery]) =>
        BoardsActions.boardOpened({ boardId, rootLabel: boardId, query: boardQuery }),
      )
      .reduce(boardsFeature.reducer, initialBoardsState),
    filterOptionsPanels: Object.fromEntries(openPanelBoardIds.map((boardId) => [boardId, true as const])),
    filterOptions,
  });

  it('requests options only for boards whose filter panel is open', () => {
    const state = createState({ b1: query, b2: otherSelectionQuery }, ['b1']);

    expect(selectFilterOptionsRequests(state)).toEqual([
      {
        key: selectionKey,
        queryKey: selectionKey,
        query: { characterType: query.characterType, selection: query.selection },
      },
    ]);
  });

  it('requests options once for boards that share a selection, whatever their filters', () => {
    const state = createState({ b1: query, b2: filteredQuery, b3: otherSelectionQuery }, ['b1', 'b2', 'b3']);

    expect(selectFilterOptionsRequests(state).map((request: FilterOptionsRequest) => request.key)).toEqual([
      selectionKey,
      getBoardFilterOptionsQueryKey(otherSelectionQuery),
    ]);
  });

  it('selects the options of a board by its selection', () => {
    const state = createState({ b1: filteredQuery }, ['b1'], { [selectionKey]: { options, state: 'READY' } });

    expect(selectBoardFilterOptions('b1')(state)).toEqual({ options, state: 'READY' });
    expect(selectBoardFilterOptions('unknown-board')(state)).toBeUndefined();
  });
});
