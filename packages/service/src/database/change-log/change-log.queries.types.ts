import type { ChangeEvent } from './change-event.types';

export interface ChangeLogRow extends ChangeEvent {
  readonly sequence: string;
}

export interface OldestOpenTransactionRow {
  readonly oldestOpenTransactionId: string;
}
