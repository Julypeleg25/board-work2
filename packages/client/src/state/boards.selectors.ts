import { createSelector } from '@ngrx/store';
import { BoardQuery, BoardResult } from '@herd/contract';
import { BoardEntry, boardsFeature } from './boards.reducer';
import { BoardRow, flattenBoardRows } from './board-rows';
import { createEqualSelector, EMPTY, selectorPerKey, setEqual, shallowArrayEqual } from './memo';

export const { selectBoards } = boardsFeature;

export const selectBoard = selectorPerKey((boardId: string) =>
  createSelector(selectBoards, (boards): BoardEntry | undefined =>
    Object.hasOwn(boards, boardId) ? boards[boardId] : undefined,
  ),
);

const selectBoardResult = selectorPerKey((boardId: string) =>
  createSelector(selectBoard(boardId), (board): BoardResult | undefined => board?.result),
);

const selectExpandedGroupIds = selectorPerKey((boardId: string) =>
  createSelector(selectBoard(boardId), (board): readonly string[] => board?.expandedGroupIds ?? EMPTY),
);

/**
 * Rows of one board for the virtual-scroll list: recomputed only when that board's result or expansion changes.
 */
export const selectBoardRows = selectorPerKey((boardId: string) =>
  createSelector(
    selectBoardResult(boardId),
    selectExpandedGroupIds(boardId),
    (result, expanded): readonly BoardRow[] => (result ? flattenBoardRows(boardId, result, expanded) : EMPTY),
  ),
);

export interface BoardSubscriptionRequest {
  requestGeneration: number;
  /** The board id. */
  key: string;
  boardId: string;
  query: BoardQuery;
  queryKey: string;
}

const sameRequests = (
  previousRequests: readonly BoardSubscriptionRequest[],
  nextRequests: readonly BoardSubscriptionRequest[],
) =>
  previousRequests.length === nextRequests.length &&
  previousRequests.every(
    (request, requestIndex) =>
      request.key === nextRequests[requestIndex].key &&
      request.queryKey === nextRequests[requestIndex].queryKey &&
      request.requestGeneration === nextRequests[requestIndex].requestGeneration,
  );

/** What the subscription layer must keep open: one request per open board; unchanged unless a query changes. */
export const selectBoardSubscriptionRequests = createEqualSelector(sameRequests)(
  selectBoards,
  (boards: Record<string, BoardEntry>): readonly BoardSubscriptionRequest[] =>
    Object.values(boards).map(({ boardId, query, queryKey, requestGeneration }) => ({
      key: boardId,
      boardId,
      query,
      queryKey,
      requestGeneration,
    })),
);

/** The current result of every open board; unchanged unless one of them changes. */
const selectResults = createEqualSelector(shallowArrayEqual)(
  selectBoards,
  (boards: Record<string, BoardEntry>): readonly (BoardResult | undefined)[] =>
    Object.values(boards).map((board) => board.result),
);

/** Eagles currently listed by any open board (the map's candidate set in the current behaviour). */
export const selectListedEagleIds = createEqualSelector(setEqual)(
  selectResults,
  (results: readonly (BoardResult | undefined)[]): ReadonlySet<string> => {
    const ids = new Set<string>();
    for (const result of results) {
      if (!result) {
        continue;
      }
      for (const eagleId of result.eagleIds) ids.add(eagleId);
      for (const group of Object.values(result.groups))
        for (const eagleId of group.eagleIds) ids.add(eagleId);
    }
    return ids;
  },
);
