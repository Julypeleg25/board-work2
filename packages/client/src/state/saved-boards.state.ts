import { createActionGroup, createFeature, createReducer, createSelector, on, props } from '@ngrx/store';
import {
  boardQuerySchema,
  type BoardCountEvent,
  type BoardCountQueryInput,
  type BoardQueryInput,
} from '@herd/models';
import { getBoardCountQueryKey, getBoardQueryKey } from '@herd/utils';
import { BoardsActions } from './boards.actions';
import { MAX_OPEN_BOARDS } from './boards.actions';
import { createEqualSelector, selectorPerKey } from './memo';

export interface SavedBoard {
  boardId: string;
  rootLabel: string;
  query: BoardQueryInput;
  boardQueryKey: string;
  countQueryKey: string;
  open: boolean;
  acknowledgedTotal?: number;
  latestTotal?: number;
  countRequestPending?: boolean;
  countError?: string;
}

export interface SavedBoardsState {
  boards: Record<string, SavedBoard>;
}

export const initialSavedBoardsState: SavedBoardsState = { boards: {} };

export type PersistedBoard = Pick<SavedBoard, 'boardId' | 'rootLabel' | 'query' | 'acknowledgedTotal'>;

export const SavedBoardsActions = createActionGroup({
  source: 'Saved Boards',
  events: {
    'Count Event Received': props<{ event: BoardCountEvent }>(),
    'Count Stream Started': props<{ boardId: string }>(),
    'Count Stream Failed': props<{ boardId: string; message: string }>(),
    'Board Deleted': props<{ boardId: string }>(),
    Restored: props<{ boards: readonly PersistedBoard[] }>(),
  },
});

export const toBoardCountQuery = (query: BoardQueryInput): BoardCountQueryInput => ({
  characterType: query.characterType,
  selection: query.selection,
  filters: query.filters,
});

const queryKeysOf = (query: BoardQueryInput): Pick<SavedBoard, 'boardQueryKey' | 'countQueryKey'> => {
  const parsedQuery = boardQuerySchema.parse(query);

  return {
    boardQueryKey: getBoardQueryKey(parsedQuery),
    countQueryKey: getBoardCountQueryKey(parsedQuery),
  };
};

const openCount = (state: SavedBoardsState) =>
  Object.values(state.boards).filter((board) => board.open).length;

export const savedBoardsFeature = createFeature({
  name: 'savedBoards',
  reducer: createReducer(
    initialSavedBoardsState,
    on(BoardsActions.boardOpened, (state, { boardId, rootLabel, query }) => {
      const existing: SavedBoard | undefined = state.boards[boardId];
      if (existing?.open) {
        return state;
      }
      if (openCount(state) >= MAX_OPEN_BOARDS) {
        return state;
      }
      const queryKeys = queryKeysOf(query);
      return withBoard(state, {
        boardId,
        rootLabel,
        query,
        ...queryKeys,
        open: true,
        acknowledgedTotal:
          existing?.countQueryKey === queryKeys.countQueryKey ? existing.acknowledgedTotal : undefined,
        latestTotal: undefined,
      });
    }),
    on(BoardsActions.boardQueryChanged, (state, { boardId, query }) => {
      const board: SavedBoard | undefined = state.boards[boardId];
      if (!board) {
        return state;
      }
      const queryKeys = queryKeysOf(query);
      if (board.boardQueryKey === queryKeys.boardQueryKey) {
        return state;
      }
      if (board.countQueryKey === queryKeys.countQueryKey) {
        return withBoard(state, {
          ...board,
          query,
          ...queryKeys,
          countRequestPending: !board.open,
          countError: undefined,
        });
      }
      return withBoard(state, {
        ...board,
        query,
        ...queryKeys,
        countRequestPending: !board.open,
        countError: undefined,
        acknowledgedTotal: undefined,
        latestTotal: undefined,
      });
    }),
    on(
      BoardsActions.boardStreamStarted,
      SavedBoardsActions.countStreamStarted,
      (state, { boardId, type }) => {
        const board: SavedBoard | undefined = state.boards[boardId];
        const open = type === BoardsActions.boardStreamStarted.type;
        return board
          ? withBoard(state, { ...board, countRequestPending: !open, countError: undefined })
          : state;
      },
    ),
    on(BoardsActions.boardEventReceived, (state, { event }) => {
      const board: SavedBoard | undefined = state.boards[event.boardId];
      return board ? withBoard(state, { ...board, acknowledgedTotal: event.result.total }) : state;
    }),
    on(BoardsActions.boardClosed, (state, { boardId }) => {
      const board: SavedBoard | undefined = state.boards[boardId];
      if (!board?.open) {
        return state;
      }
      return withBoard(state, {
        ...board,
        open: false,
        countRequestPending: true,
        countError: undefined,
        latestTotal: undefined,
      });
    }),
    on(SavedBoardsActions.countStreamFailed, (state, { boardId, message }) => {
      const board: SavedBoard | undefined = state.boards[boardId];
      return board ? withBoard(state, { ...board, countRequestPending: false, countError: message }) : state;
    }),
    on(SavedBoardsActions.countEventReceived, (state, { event }) => {
      const board: SavedBoard | undefined = state.boards[event.boardId];
      if (!board) {
        return state;
      }
      return withBoard(state, {
        ...board,
        latestTotal: event.total,
        countRequestPending: false,
        countError: undefined,
        acknowledgedTotal: board.acknowledgedTotal ?? event.total,
      });
    }),
    on(SavedBoardsActions.boardDeleted, (state, { boardId }) => {
      if (!state.boards[boardId]) {
        return state;
      }
      const { [boardId]: _deleted, ...boards } = state.boards;
      return { ...state, boards };
    }),
    on(SavedBoardsActions.restored, (state, { boards }) => ({
      ...state,
      boards: {
        ...state.boards,
        ...Object.fromEntries(
          boards.map((persisted) => [
            persisted.boardId,
            { ...persisted, ...queryKeysOf(persisted.query), open: false, countRequestPending: true },
          ]),
        ),
      },
    })),
  ),
});

function withBoard(state: SavedBoardsState, board: SavedBoard): SavedBoardsState {
  return { ...state, boards: { ...state.boards, [board.boardId]: board } };
}

export const { selectBoards: selectSavedBoardMap } = savedBoardsFeature;

export const selectSavedBoard = selectorPerKey((boardId: string) =>
  createSelector(selectSavedBoardMap, (boards): SavedBoard | undefined => boards[boardId]),
);

export function hasBadge(board: SavedBoard | undefined): boolean {
  return (
    !!board &&
    !board.open &&
    board.latestTotal !== undefined &&
    board.acknowledgedTotal !== undefined &&
    board.latestTotal !== board.acknowledgedTotal
  );
}

export interface CountSubscriptionRequest {
  key: string;
  boardId: string;
  query: BoardCountQueryInput;
  queryKey: string;
}

const sameRequests = (
  previousRequests: readonly CountSubscriptionRequest[],
  nextRequests: readonly CountSubscriptionRequest[],
) =>
  previousRequests.length === nextRequests.length &&
  previousRequests.every(
    (request, requestIndex) =>
      request.key === nextRequests[requestIndex].key &&
      request.queryKey === nextRequests[requestIndex].queryKey,
  );

export const selectCountSubscriptionRequests = createEqualSelector(sameRequests)(
  selectSavedBoardMap,
  (boards: Record<string, SavedBoard>): readonly CountSubscriptionRequest[] =>
    Object.values(boards)
      .filter((board) => !board.open)
      .map((board) => ({
        key: board.boardId,
        boardId: board.boardId,
        query: toBoardCountQuery(board.query),
        queryKey: board.countQueryKey,
      })),
);

export const selectPersistedBoards = createSelector(selectSavedBoardMap, (boards): PersistedBoard[] =>
  Object.values(boards).map(({ boardId, rootLabel, query, acknowledgedTotal }) => ({
    boardId,
    rootLabel,
    query,
    ...(acknowledgedTotal === undefined ? {} : { acknowledgedTotal }),
  })),
);
