import { withCurrentRequest } from './current-request';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { BoardQuery, BoardResult } from '@herd/contract';
import {
  BoardsActions,
  boardsFeature,
  buildBoardQuery,
  eagleAbsenceFeature,
  EagleViewsActions,
  initialBoardsState,
  parseIds,
  selectBoardRows,
  selectBoardSubscriptionRequests,
  selectIsEagleMissing,
  selectListedEagleIds,
  withGroupBy,
} from '../src';

const query = (groupBy: BoardQuery['groupBy'] = []): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { wolfIds: ['w1'] },
  filters: {},
  groupBy,
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 500,
});

describe('board query builders (WEB-09)', () => {
  it('parses distinct ids separated by commas or whitespace', () => {
    expect(parseIds(' w1, w2  w1,\nw3 ')).toEqual(['w1', 'w2', 'w3']);
  });

  it.each([
    { text: '', expected: [] },
    { text: ' , \n\t', expected: [] },
    { text: '0, 0', expected: ['0'] },
    { text: '0, first', expected: ['0', 'first'] },
  ])('removes only empty identifiers from $text', ({ text, expected }) =>
    expect(parseIds(text)).toEqual(expected),
  );

  it('builds nothing for an empty selection', () => {
    const form = {
      herdEnvironment: 'LOCAL',
      kind: 'foxIds',
      ids: ' , ',
      groupBy: '',
      sort: 'EAGLE_ID',
      direction: 'ASC',
      limit: 500,
    } as const;
    expect(buildBoardQuery(form)).toBeNull();
  });

  it('sets, moves and clears grouping levels without repeating an option', () => {
    expect(withGroupBy(query(['FANG', 'WOLF']), 0, 'WOLF').groupBy).toEqual(['WOLF']);
    expect(withGroupBy(query(['FANG']), 1, 'WOLF').groupBy).toEqual(['FANG', 'WOLF']);
    expect(withGroupBy(query(['FANG', 'WOLF']), 0, '').groupBy).toEqual([]);
    expect(withGroupBy(query(['FANG', 'WOLF']), 1, '').groupBy).toEqual(['FANG']);
  });
});

describe('selector memoization (NGRX-09)', () => {
  const result: BoardResult = {
    total: 2,
    limit: 500,
    truncated: false,
    eagleIds: ['e1', 'e2'],
    rootGroupIds: [],
    groups: {},
  };
  const opened = (id: string) => BoardsActions.boardOpened({ boardId: id, rootLabel: id, query: query() });
  const snapshot = (id: string, revision: number) =>
    BoardsActions.boardEventReceived({
      event: { kind: 'snapshot', boardId: id, epoch: 'x', revision, result },
    });

  let state = withCurrentRequest(boardsFeature.reducer)(initialBoardsState, opened('a'));
  state = withCurrentRequest(boardsFeature.reducer)(state, opened('b'));
  state = withCurrentRequest(boardsFeature.reducer)(state, snapshot('a', 1));
  const root = (boards: typeof state) => ({ boards });

  it("keeps one board's rows when another board changes", () => {
    const before = selectBoardRows('a')(root(state));
    const after = selectBoardRows('a')(
      root(withCurrentRequest(boardsFeature.reducer)(state, snapshot('b', 1))),
    );
    expect(after).toBe(before);
  });

  it('keeps the listed ids and the subscription requests when only a status changes', () => {
    const status = withCurrentRequest(boardsFeature.reducer)(
      state,
      BoardsActions.boardEventReceived({ event: { kind: 'status', boardId: 'a', state: 'STALE' } }),
    );
    expect(selectListedEagleIds(root(status))).toBe(selectListedEagleIds(root(state)));
    expect(selectBoardSubscriptionRequests(root(status))).toBe(selectBoardSubscriptionRequests(root(state)));
  });

  it('returns the same selector instance per board id', () => {
    expect(selectBoardRows('a')).toBe(selectBoardRows('a'));
  });
});

describe('eagle absence (WEB-05)', () => {
  it('records missing eagles until they are received or the viewports reset', () => {
    let state = eagleAbsenceFeature.reducer(
      {},
      EagleViewsActions.viewsMissing({ view: 'CARD', eagleIds: ['e1'] }),
    );
    expect(selectIsEagleMissing('CARD', 'e1').projector(state)).toBe(true);
    state = eagleAbsenceFeature.reducer(
      state,
      EagleViewsActions.viewsReceived({ views: [{ eagleId: 'e1', view: 'CARD', token: 't', data: {} }] }),
    );
    expect(state).toEqual({});
  });
});
