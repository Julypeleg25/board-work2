import {
  createAction,
  createActionGroup,
  createFeature,
  createReducer,
  createSelector,
  on,
  props,
} from '@ngrx/store';
import {
  type BoardCountEvent,
  type BoardCountQuery,
  type BoardQuery,
  boardCountCacheKey,
  countQueryOf,
  boardQueryCacheKey,
} from '@herd/contract';
import { BoardsActions, nextRequestGeneration, type RequestIdentity } from './boards.actions';
import { MAX_OPEN_BOARDS } from './boards.actions';
import { createEqualSelector, selectorPerKey } from './memo';

/**
 * A board the user keeps, open or closed. A closed board watches its exact total; it shows a badge exactly when
 * the latest confirmed total differs from the total the user last saw (`acknowledgedTotal`).
 */
export interface SavedBoard {
  boardId: string;
  rootLabel: string;
  query: BoardQuery;
  /**
   * Keys of `query` and of its count query, set in the same update as `query` (and derived again on restore, never
   * read from storage), so stream events compare stored strings instead of normalizing the query again.
   */
  boardQueryKey: string;
  countQueryKey: string;
  open: boolean;
  requestGeneration: number;
  operationGeneration?: number;
  /** The total the user last saw: set when an open board presents a snapshot. */
  acknowledgedTotal?: number;
  /** The newest exact total from the count stream while closed. */
  latestTotal?: number;
  countRequestPending?: boolean;
  countError?: string;
}

export interface SavedBoardsState {
  boards: Record<string, SavedBoard>;
}

export const initialSavedBoardsState: SavedBoardsState = { boards: {} };

/** What is persisted per board: its definition and what the user last saw. */
export type PersistedBoard = Pick<
  SavedBoard,
  'boardId' | 'rootLabel' | 'query' | 'open' | 'acknowledgedTotal'
>;

const savedEvents = createActionGroup({
  source: 'Saved Boards',
  events: {
    'Count Event Received': props<RequestIdentity & { event: BoardCountEvent }>(),
    'Count Stream Started': props<RequestIdentity & { boardId: string; operationGeneration: number }>(),
    'Count Stream Failed': props<
      RequestIdentity & { boardId: string; operationGeneration: number; message: string }
    >(),
    'Board Deleted': props<{ boardId: string }>(),
  },
});
export const SavedBoardsActions = {
  ...savedEvents,
  restored: createAction('[Saved Boards] Restored', ({ boards }: { boards: readonly PersistedBoard[] }) => ({
    boards: boards.map((board) => ({ ...board, requestGeneration: nextRequestGeneration() })),
  })),
};

const queryKeysOf = (query: BoardQuery): Pick<SavedBoard, 'boardQueryKey' | 'countQueryKey'> => ({
  boardQueryKey: boardQueryCacheKey(query),
  countQueryKey: boardCountCacheKey(countQueryOf(query)),
});

const openCount = (state: SavedBoardsState) =>
  Object.values(state.boards).filter((board) => board.open).length;

export const savedBoardsFeature = createFeature({
  name: 'savedBoards',
  reducer: createReducer(
    initialSavedBoardsState,
    on(BoardsActions.boardOpened, (state, { boardId, rootLabel, query, requestGeneration }) => {
      const existing = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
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
        requestGeneration,
        operationGeneration: undefined,
        latestTotal: undefined,
      });
    }),
    on(BoardsActions.boardQueryChanged, (state, { boardId, query, requestGeneration }) => {
      const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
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
          requestGeneration,
          countRequestPending: !board.open,
          countError: undefined,
          operationGeneration: undefined,
        });
      }
      // Another count query: the total the user saw belongs to the old one. Until the new query presents a snapshot
      // (or, once closed, sends its first count) there is nothing to compare with, so no badge.
      return withBoard(state, {
        ...board,
        query,
        ...queryKeys,
        requestGeneration,
        countRequestPending: !board.open,
        countError: undefined,
        operationGeneration: undefined,
        acknowledgedTotal: undefined,
        latestTotal: undefined,
      });
    }),
    on(
      BoardsActions.boardStreamStarted,
      SavedBoardsActions.countStreamStarted,
      (state, { boardId, requestGeneration, queryKey, operationGeneration, type }) => {
        const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
        if (
          !board ||
          board.requestGeneration !== requestGeneration ||
          operationGeneration <= (board.operationGeneration ?? -1)
        ) {
          return state;
        }
        const open = type === BoardsActions.boardStreamStarted.type;
        if (open !== board.open || queryKey !== (open ? board.boardQueryKey : board.countQueryKey)) {
          return state;
        }
        return withBoard(state, {
          ...board,
          operationGeneration,
          countRequestPending: !open,
          countError: undefined,
        });
      },
    ),
    on(
      BoardsActions.boardEventReceived,
      (state, { event, requestGeneration, queryKey, operationGeneration }) => {
        const board = Object.hasOwn(state.boards, event.boardId) ? state.boards[event.boardId] : undefined;
        if (!board?.open || event.kind !== 'snapshot') {
          return state;
        }
        if (
          board.requestGeneration !== requestGeneration ||
          board.operationGeneration !== operationGeneration ||
          board.boardQueryKey !== queryKey
        ) {
          return state;
        }
        // An open board presents its snapshot: that total is what the user has seen.
        return withBoard(state, {
          ...board,
          acknowledgedTotal: event.result.total,
        });
      },
    ),
    on(BoardsActions.boardClosed, (state, { boardId, requestGeneration }) => {
      const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
      if (!board?.open) {
        return state;
      }
      return withBoard(state, {
        ...board,
        open: false,
        countRequestPending: true,
        countError: undefined,
        requestGeneration,
        operationGeneration: undefined,
        latestTotal: undefined,
      });
    }),
    on(
      SavedBoardsActions.countStreamFailed,
      (state, { boardId, requestGeneration, queryKey, operationGeneration, message }) => {
        const board = Object.hasOwn(state.boards, boardId) ? state.boards[boardId] : undefined;
        return board &&
          !board.open &&
          board.requestGeneration === requestGeneration &&
          board.operationGeneration === operationGeneration &&
          board.countQueryKey === queryKey
          ? withBoard(state, { ...board, countRequestPending: false, countError: message })
          : state;
      },
    ),
    on(
      SavedBoardsActions.countEventReceived,
      (state, { event, requestGeneration, queryKey, operationGeneration }) => {
        const board = Object.hasOwn(state.boards, event.boardId) ? state.boards[event.boardId] : undefined;
        if (!board || board.open) {
          return state;
        }
        if (
          board.requestGeneration !== requestGeneration ||
          board.operationGeneration !== operationGeneration ||
          board.countQueryKey !== queryKey
        ) {
          return state;
        }
        return withBoard(state, {
          ...board,
          latestTotal: event.total,
          countRequestPending: false,
          countError: undefined,
          // a board restored without a remembered total starts from the first confirmed one
          acknowledgedTotal: board.acknowledgedTotal ?? event.total,
        });
      },
    ),
    on(SavedBoardsActions.boardDeleted, (state, { boardId }) => {
      if (!Object.hasOwn(state.boards, boardId)) {
        return state;
      }
      const { [boardId]: _deleted, ...boards } = state.boards;
      return { ...state, boards };
    }),
    on(SavedBoardsActions.restored, (state, { boards }) => {
      const next = new Map(Object.entries(state.boards));
      for (const persisted of boards) {
        if (next.has(persisted.boardId)) {
          continue;
        }
        next.set(persisted.boardId, {
          ...persisted,
          ...queryKeysOf(persisted.query),
          open: false,
          countRequestPending: true,
        });
      }
      return { ...state, boards: Object.fromEntries(next) };
    }),
  ),
});

function withBoard(state: SavedBoardsState, board: SavedBoard): SavedBoardsState {
  return { ...state, boards: { ...state.boards, [board.boardId]: board } };
}

export const { selectBoards: selectSavedBoardMap } = savedBoardsFeature;

export const selectSavedBoard = selectorPerKey((boardId: string) =>
  createSelector(selectSavedBoardMap, (boards): SavedBoard | undefined =>
    Object.hasOwn(boards, boardId) ? boards[boardId] : undefined,
  ),
);

/** True when a closed board's exact total changed since the user last saw it. */
export function hasBadge(board: SavedBoard | undefined): boolean {
  return (
    !!board &&
    !board.open &&
    board.latestTotal !== undefined &&
    board.acknowledgedTotal !== undefined &&
    board.latestTotal !== board.acknowledgedTotal
  );
}

export const selectBoardBadge = selectorPerKey((boardId: string) =>
  createSelector(selectSavedBoard(boardId), (board): boolean => hasBadge(board)),
);

export const selectCanOpenBoard = createSelector(
  selectSavedBoardMap,
  (boards): boolean => Object.values(boards).filter((board) => board.open).length < MAX_OPEN_BOARDS,
);

export interface CountSubscriptionRequest {
  requestGeneration: number;
  key: string;
  boardId: string;
  query: BoardCountQuery;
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
      request.queryKey === nextRequests[requestIndex].queryKey &&
      request.requestGeneration === nextRequests[requestIndex].requestGeneration,
  );

/** One count stream per closed board; unchanged unless a closed board's count query changes. */
export const selectCountSubscriptionRequests = createEqualSelector(sameRequests)(
  selectSavedBoardMap,
  (boards: Record<string, SavedBoard>): readonly CountSubscriptionRequest[] =>
    Object.values(boards)
      .filter((board) => !board.open)
      .map((board) => ({
        key: board.boardId,
        boardId: board.boardId,
        query: countQueryOf(board.query),
        requestGeneration: board.requestGeneration,
        queryKey: board.countQueryKey,
      })),
);

/** What persistence writes: definitions and acknowledged totals, never results. */
export const selectPersistedBoards = createSelector(selectSavedBoardMap, (boards): PersistedBoard[] =>
  Object.values(boards).map(({ boardId, rootLabel, query, open, acknowledgedTotal }) => ({
    boardId,
    rootLabel,
    query,
    open,
    ...(acknowledgedTotal === undefined ? {} : { acknowledgedTotal }),
  })),
);
