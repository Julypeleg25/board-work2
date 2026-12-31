import { createFeature, createReducer, on } from '@ngrx/store';
import {
  boardQuerySchema,
  type BoardQueryInput,
  type BoardResult,
  type BoardResultEvent,
} from '@herd/models';
import { getBoardQueryKey, getBoardFilterOptionsQueryKey } from '@herd/utils';
import { BoardsActions, MAX_OPEN_BOARDS } from './boards.actions';
import { SavedBoardsActions } from './saved-boards.state';

export interface BoardEntry {
  boardId: string;
  rootLabel: string;
  query: BoardQueryInput;
  queryKey: string;
  filterOptionsQueryKey: string;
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
    on(BoardsActions.boardOpened, (state, { boardId, rootLabel, query }) =>
      state.boards[boardId] || Object.keys(state.boards).length >= MAX_OPEN_BOARDS
        ? state
        : withBoard(state, {
            boardId,
            rootLabel,
            query,
            queryKey: getBoardQueryKey(boardQuerySchema.parse(query)),
            filterOptionsQueryKey: getBoardFilterOptionsQueryKey(query),
            requestPending: true,
            expandedGroupIds: [],
          }),
    ),
    on(BoardsActions.boardQueryChanged, (state, { boardId, query }) => {
      const board: BoardEntry | undefined = state.boards[boardId];
      const queryKey = getBoardQueryKey(boardQuerySchema.parse(query));
      if (!board || board.queryKey === queryKey) {
        return state;
      }
      return withBoard(state, {
        ...board,
        query,
        queryKey,
        filterOptionsQueryKey: getBoardFilterOptionsQueryKey(query),
        result: undefined,
        requestPending: true,
        error: undefined,
        expandedGroupIds: [],
      });
    }),
    on(BoardsActions.boardClosed, SavedBoardsActions.boardDeleted, (state, { boardId }) => {
      if (!state.boards[boardId]) {
        return state;
      }
      const { [boardId]: _closed, ...boards } = state.boards;
      return { ...state, boards };
    }),
    on(BoardsActions.boardStreamStarted, (state, { boardId }) => {
      const board: BoardEntry | undefined = state.boards[boardId];
      return board ? withBoard(state, { ...board, requestPending: true, error: undefined }) : state;
    }),
    on(BoardsActions.boardStreamFailed, (state, { boardId, message }) => {
      const board: BoardEntry | undefined = state.boards[boardId];
      return board ? withBoard(state, { ...board, requestPending: false, error: message }) : state;
    }),
    on(BoardsActions.boardEventReceived, (state, { event }) => {
      const board: BoardEntry | undefined = state.boards[event.boardId];
      return board ? withBoard(state, applyEvent(board, event)) : state;
    }),
    on(BoardsActions.groupToggled, (state, { boardId, groupId }) => {
      const board: BoardEntry | undefined = state.boards[boardId];
      if (!board?.result?.groups[groupId]) {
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
    expandedGroupIds: board.expandedGroupIds.filter((id) => event.result.groups[id]),
  };
}

function withBoard(state: BoardsState, board: BoardEntry): BoardsState {
  return { ...state, boards: { ...state.boards, [board.boardId]: board } };
}
