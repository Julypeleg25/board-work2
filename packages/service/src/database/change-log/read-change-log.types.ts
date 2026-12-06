import type { WalPosition } from '../wal/wal-position.types';
import type { ChangeEvent } from './change-event.types';
import type { CHANGE_LOG_READ_RESULT } from './change-log.constants';

export interface ChangeLogReadState {
  readonly readPosition: ChangeLogReadPosition;
  readonly hasMissedChanges: boolean;
}

export type ChangeLogReadPosition = string;

export type ChangeLogReadResult =
  | {
      readonly kind: typeof CHANGE_LOG_READ_RESULT.MISSED_CHANGES;
      readonly nextReadPosition: ChangeLogReadPosition;
      readonly requiredWalPosition: WalPosition;
    }
  | {
      readonly kind: typeof CHANGE_LOG_READ_RESULT.READ;
      readonly changes: readonly ChangeEvent[];
      readonly nextReadPosition: ChangeLogReadPosition;
      readonly requiredWalPosition: WalPosition;
    };
