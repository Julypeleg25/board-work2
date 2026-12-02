import { createActionGroup, createFeature, createReducer, on, props } from '@ngrx/store';
import type { ConnectionState } from '../transport/herd-socket';
import { EagleViewsActions } from '../eagle-views/eagle-views.state';

/** The socket's state and the last item-sync failure, for the UI's connection banner. */
export interface ConnectionFeatureState {
  state: ConnectionState;
  lastError: { message: string; at: number } | null;
}

export const ConnectionActions = createActionGroup({
  source: 'Connection',
  events: {
    'State Changed': props<{ state: ConnectionState }>(),
  },
});

export const connectionFeature = createFeature({
  name: 'connection',
  reducer: createReducer<ConnectionFeatureState>(
    { state: 'connecting', lastError: null },
    on(ConnectionActions.stateChanged, (current, { state }) =>
      current.state === state ? current : { ...current, state },
    ),
    on(EagleViewsActions.syncFailed, (current, { message, at }) => ({
      ...current,
      lastError: { message, at },
    })),
  ),
});
