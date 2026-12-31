import type { ChangeEvent } from './change-event.types';

export interface DatabaseChangeMonitorListeners {
  readonly onDatabaseChanges: (changes: readonly ChangeEvent[]) => void;
  readonly onPollingAvailable: () => void;
  readonly onPollingOutage: () => void;
}
