import { createActionGroup, props } from '@ngrx/store';
import type { BoardQueryInput, BoardResultEvent } from '@herd/models';

export const MAX_OPEN_BOARDS = 10;

export const BoardsActions = createActionGroup({
  source: 'Boards',
  events: {
    'Board Opened': props<{ boardId: string; rootLabel: string; query: BoardQueryInput }>(),
    'Board Query Changed': props<{ boardId: string; query: BoardQueryInput }>(),
    'Board Closed': props<{ boardId: string }>(),
    'Board Event Received': props<{ event: BoardResultEvent }>(),
    'Board Stream Started': props<{ boardId: string }>(),
    'Board Stream Failed': props<{ boardId: string; message: string }>(),
    'Group Toggled': props<{ boardId: string; groupId: string }>(),
  },
});
