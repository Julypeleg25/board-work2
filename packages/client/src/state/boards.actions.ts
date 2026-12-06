import { createAction, createActionGroup, props } from '@ngrx/store';
import type { BoardQuery, BoardResultEvent } from '@herd/contract';

export const MAX_OPEN_BOARDS = 10;

let generation = 0;
export const nextRequestGeneration = (): number => ++generation;
export interface RequestIdentity {
  requestGeneration: number;
  queryKey: string;
  operationGeneration?: number;
}

const events = createActionGroup({
  source: 'Boards',
  events: {
    'Board Event Received': props<RequestIdentity & { event: BoardResultEvent }>(),
    'Board Stream Started': props<RequestIdentity & { boardId: string; operationGeneration: number }>(),
    'Board Stream Failed': props<
      RequestIdentity & { boardId: string; operationGeneration: number; message: string }
    >(),
    'Group Toggled': props<{ boardId: string; groupId: string }>(),
  },
});

export const BoardsActions = {
  ...events,
  boardOpened: createAction(
    '[Boards] Board Opened',
    (value: { boardId: string; rootLabel: string; query: BoardQuery }) => ({
      ...value,
      requestGeneration: nextRequestGeneration(),
    }),
  ),
  boardQueryChanged: createAction(
    '[Boards] Board Query Changed',
    (value: { boardId: string; query: BoardQuery }) => ({
      ...value,
      requestGeneration: nextRequestGeneration(),
    }),
  ),
  boardClosed: createAction('[Boards] Board Closed', (value: { boardId: string }) => ({
    ...value,
    requestGeneration: nextRequestGeneration(),
  })),
};
