import type { DatabaseChangeNotification } from './change-event.types';

export interface DatabaseChangeMonitorListeners {
  readonly onDatabaseChanges: (notification: DatabaseChangeNotification) => void;
  readonly onResumeFetches: () => void;
}
