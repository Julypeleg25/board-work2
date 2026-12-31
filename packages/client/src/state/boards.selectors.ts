import { createSelector } from '@ngrx/store';
import { BoardQueryInput, BoardResult } from '@herd/models';
import { BoardEntry, boardsFeature } from './boards.reducer';
import { BoardRow, flattenBoardRows } from './board-rows';
import { createEqualSelector, EMPTY, selectorPerKey } from './memo';

export const { selectBoards } = boardsFeature;

export const selectBoard = selectorPerKey((boardId: string) =>
  createSelector(selectBoards, (boards): BoardEntry | undefined => boards[boardId]),
);

const selectBoardResult = selectorPerKey((boardId: string) =>
  createSelector(selectBoard(boardId), (board): BoardResult | undefined => board?.result),
);

const selectExpandedGroupIds = selectorPerKey((boardId: string) =>
  createSelector(selectBoard(boardId), (board): readonly string[] => board?.expandedGroupIds ?? EMPTY),
);

export const selectBoardRows = selectorPerKey((boardId: string) =>
  createSelector(
    selectBoardResult(boardId),
    selectExpandedGroupIds(boardId),
    (result, expanded): readonly BoardRow[] => (result ? flattenBoardRows(boardId, result, expanded) : EMPTY),
  ),
);

export interface BoardSubscriptionRequest {
  key: string;
  boardId: string;
  query: BoardQueryInput;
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
      request.queryKey === nextRequests[requestIndex].queryKey,
  );

export const selectBoardSubscriptionRequests = createEqualSelector(sameRequests)(
  selectBoards,
  (boards: Record<string, BoardEntry>): readonly BoardSubscriptionRequest[] =>
    Object.values(boards).map(({ boardId, query, queryKey }) => ({ key: boardId, boardId, query, queryKey })),
);
