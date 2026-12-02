import { Action } from '@ngrx/store';
import { BoardQuery, boardCountCacheKey, countQueryOf, boardQueryCacheKey } from '@herd/contract';

/** Legacy scenario fixtures simulate a delivery from the currently open request. Race tests supply identity explicitly. */
export function withCurrentRequest<
  S extends { boards: Record<string, { query: BoardQuery; requestGeneration: number }> },
>(reducer: (state: S | undefined, action: Action) => S): (state: S | undefined, action: Action) => S {
  return (state, action) => {
    if ('event' in action && !('requestGeneration' in action)) {
      const event = action.event as { boardId: string };
      const board = state?.boards[event.boardId];
      if (board)
        return reducer(state, {
          ...action,
          requestGeneration: board.requestGeneration,
          fingerprint: action.type.includes('Count Event')
            ? boardCountCacheKey(countQueryOf(board.query))
            : boardQueryCacheKey(board.query),
        } as Action);
    }
    return reducer(state, action);
  };
}
