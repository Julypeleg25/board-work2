import type { Log } from '../common/log.types';
import type { Stop } from '../common/stop.types';

export interface LeaderOptions {
  readonly primaryUrl: string;
  readonly startWork: () => Stop;
  readonly log: Log;
  readonly checkIntervalMs?: number;
}

export interface LeaderLockRow {
  readonly is_leader: boolean;
}
