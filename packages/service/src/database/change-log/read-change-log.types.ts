import type { WalPosition } from '../wal/wal-position.types';
import type { ChangeEvent } from './change-event.types';

export type ChangeLogReadPosition = string;

export interface ChangeLogReadResult {
  readonly changes: readonly ChangeEvent[];
  readonly changeDetectionDelaySeconds: number;
  readonly nextReadPosition: ChangeLogReadPosition;
  readonly requiredWalPosition: WalPosition;
}
