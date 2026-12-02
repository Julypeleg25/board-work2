import type { WalPosition } from '../wal/wal-position.types';
import type { ChangeEvent } from './change-event.types';
import type { CHANGE_LOG_READ_RESULT } from './change-log.constants';

export interface ChangeLogState {
  readonly readPosition: ChangeLogReadPosition;
  /** Cleanup may have deleted rows the previous read could not see yet; conservative, so it can be a false alarm. */
  readonly hasMissedChanges: boolean;
}

/** Native PostgreSQL transaction snapshot from the last successfully processed change-log read. */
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
