import type { WalPosition } from '../wal/wal-position.types';
import type { DatabaseChangeNotification } from './change-event.types';
import type { CHANGE_MONITOR_STATUS, CHANGE_POLL_STATUS } from './database-change-monitor.constants';

export type DatabaseChangeListener = (notification: DatabaseChangeNotification) => void;

/** Invalidates every active result: the next fetch of each must include `requiredWalPosition`. */
export type MissedChangesListener = (requiredWalPosition: WalPosition) => void;

export interface DatabaseChangeMonitorConfig {
  /** Delay after a completed poll before the next one starts. */
  readonly pollIntervalMs: number;
}

export type ChangePollStatus = (typeof CHANGE_POLL_STATUS)[keyof typeof CHANGE_POLL_STATUS];

export type DatabaseChangeMonitorStatus = (typeof CHANGE_MONITOR_STATUS)[keyof typeof CHANGE_MONITOR_STATUS];

export interface DatabaseChangeMonitorHealth {
  status: DatabaseChangeMonitorStatus;
  isHealthy: boolean;
  lastSuccessfulPollAt?: number;
}
