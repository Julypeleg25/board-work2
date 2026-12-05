import type { WalPosition } from '../wal/wal-position.types';
import type { ChangeEvent } from './change-event.types';
import type { CHANGE_LOG_READ_RESULT } from './change-log.constants';

export interface ChangeLogReadState {
  readonly readPosition: ChangeLogReadPosition;
  /** Conservative indication that cleanup may have deleted rows not visible to the previous read; false alarms occur. */
  readonly hasMissedChanges: boolean;
}

/**
 * Native PostgreSQL transaction snapshot used to track change-log visibility, not a WAL LSN or replica replay
 * position.
 */
export type ChangeLogReadPosition = string;

export type ChangeLogReadResult =
  | {
      readonly kind: typeof CHANGE_LOG_READ_RESULT.MISSED_CHANGES;
      /** The current snapshot: polling continues from here once every active result was invalidated. */
      readonly nextReadPosition: ChangeLogReadPosition;
      /** Sampled after the snapshot: a read including it reflects every change visible in that snapshot. */
      readonly requiredWalPosition: WalPosition;
    }
  | {
      readonly kind: typeof CHANGE_LOG_READ_RESULT.READ;
      readonly changes: readonly ChangeEvent[];
      readonly nextReadPosition: ChangeLogReadPosition;
      /** Sampled after the rows: a replica at this position includes every row read. */
      readonly requiredWalPosition: WalPosition;
    };
