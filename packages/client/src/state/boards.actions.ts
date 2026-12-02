import { createAction, createActionGroup, props } from '@ngrx/store';
import type { BoardQuery, BoardSnapshotEvent } from '@herd/contract';

/** At most this many boards are open at once (normal use is 2–4); the boards and saved-boards states both apply it. */
export const MAX_OPEN_BOARDS = 10;

let generation = 0;
export const nextRequestGeneration = (): number => ++generation;
/**
 * Which request an action belongs to. `queryKey` identifies the normalized query the stream was opened for;
 * `operationGeneration` identifies the subscription attempt. Equal query keys do not make an event current.
 */
export interface RequestIdentity {
  requestGeneration: number;
  queryKey: string;
  operationGeneration?: number;
}

const events = createActionGroup({
  source: 'Boards',
  events: {
    'Board Event Received': props<RequestIdentity & { event: BoardSnapshotEvent }>(),
    'Board Stream Started': props<RequestIdentity & { boardId: string; operationGeneration: number }>(),
    'Board Stream Failed': props<
      RequestIdentity & { boardId: string; operationGeneration: number; message: string }
    >(),
    'Group Toggled': props<{ boardId: string; groupId: string }>(),
  },
});

// Allocate identity at action creation, so both reducers receive the same generation and remain pure.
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
