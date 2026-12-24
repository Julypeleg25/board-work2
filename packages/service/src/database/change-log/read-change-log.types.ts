import type { ChangeEvent } from './change-event.types';

export interface ChangeLogReadPosition {
  readonly oldestRunningTransactionId: string;
  readonly readSequences: ReadonlySet<string>;
}

export interface ChangeLogReadResult {
  readonly changes: readonly ChangeEvent[];
  readonly changeDetectionDelaySeconds: number;
  readonly nextReadPosition: ChangeLogReadPosition;
  readonly replayedLsn: string;
}
