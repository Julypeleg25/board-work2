import { createFeature, createReducer, on } from '@ngrx/store';
import {
  type BoardQuery,
  type BoardResult,
  type BoardResultEvent,
  boardQueryCacheKey,
  getFilterOptionsKey,
} from '@herd/contract';
import { BoardsActions, MAX_OPEN_BOARDS } from './boards.actions';
import { SavedBoardsActions } from './saved-boards.state';

export interface BoardEntry {
  boardId: string;
  rootLabel: string;
  query: BoardQuery;
  queryKey: string;
  filterOptionsQueryKey: string;
  requestGeneration: number;
  operationGeneration?: number;
  result?: BoardResult;
  requestPending: boolean;
  error?: string;
  expandedGroupIds: string[];
}

export interface BoardsState {
  boards: Record<string, BoardEntry>;
}

export const initialBoardsState: BoardsState = { boards: {} };

export const boardsFeature = createFeature({
  name: 'boards',
  reducer: createReducer(
    initialBoardsState,
    on(BoardsActions.boardOpened, (state, { boardId, rootLabel, query, requestGeneration }) =>
      Object.hasOwn(state.boards, boardId) || Object.keys(state.boards).length >= MAX_OPEN_BOARDS
        ? state
        : withBoard(state, {
            boardId,
            rootLabel,
            query,
            queryKey: boardQueryCacheKey(query),
            filterOptionsQueryKey: getFilterOptionsKey(query),
            requestGeneration,
            requestPending: true,
            expandedGroupIds: [],
          }),
    ),
    on(BoardsActions.boardQueryChanged, (state, { boardId, query, requestGeneration }) => {
      const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
      const queryKey = boardQueryCacheKey(query);
      if (!board || board.queryKey === queryKey) {
        return state;
      }
      return withBoard(state, {
        ...board,
        query,
        queryKey,
        filterOptionsQueryKey: getFilterOptionsKey(query),
        requestGeneration,
        operationGeneration: undefined,
        result: undefined,
        requestPending: true,
        error: undefined,
        expandedGroupIds: [],
      });
    }),
    on(BoardsActions.boardClosed, SavedBoardsActions.boardDeleted, (state, { boardId }) => {
      if (!Object.hasOwn(state.boards, boardId)) {
        return state;
      }
      const { [boardId]: _closed, ...boards } = state.boards;
      return { ...state, boards };
    }),
    on(
      BoardsActions.boardStreamStarted,
      (state, { boardId, requestGeneration, queryKey, operationGeneration }) => {
        const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
        if (
          !board ||
          board.requestGeneration !== requestGeneration ||
          board.queryKey !== queryKey ||
          operationGeneration <= (board.operationGeneration ?? -1)
        ) {
          return state;
        }
        return withBoard(state, {
          ...board,
          operationGeneration,
          requestPending: true,
          error: undefined,
        });
      },
    ),
    on(
      BoardsActions.boardStreamFailed,
      (state, { boardId, requestGeneration, queryKey, operationGeneration, message }) => {
        const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
        return board &&
          board.requestGeneration === requestGeneration &&
          board.queryKey === queryKey &&
          board.operationGeneration === operationGeneration
          ? withBoard(state, { ...board, requestPending: false, error: message })
          : state;
      },
    ),
    on(
      BoardsActions.boardEventReceived,
      (state, { event, requestGeneration, queryKey, operationGeneration }) => {
        const board = Object.hasOwn(state.boards, event.boardId) ? state.boards[event.boardId] : undefined;
        return board &&
          board.requestGeneration === requestGeneration &&
          board.queryKey === queryKey &&
          board.operationGeneration === operationGeneration
          ? withBoard(state, applyEvent(board, event))
          : state;
      },
    ),
    on(BoardsActions.groupToggled, (state, { boardId, groupId }) => {
      const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
      if (!board?.result || !Object.hasOwn(board.result.groups, groupId)) {
        return state;
      }
      const expanded = board.expandedGroupIds.includes(groupId)
        ? board.expandedGroupIds.filter((id) => id !== groupId)
        : [...board.expandedGroupIds, groupId];
      return withBoard(state, { ...board, expandedGroupIds: expanded });
    }),
  ),
});

function applyEvent(board: BoardEntry, event: BoardResultEvent): BoardEntry {
  return {
    ...board,
    result: event.result,
    requestPending: false,
    error: undefined,
    expandedGroupIds: board.expandedGroupIds.filter((id) => Object.hasOwn(event.result.groups, id)),
  };
}

function withBoard(state: BoardsState, board: BoardEntry): BoardsState {
  return { ...state, boards: { ...state.boards, [board.boardId]: board } };
}
