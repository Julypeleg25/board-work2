import type { ChangeEvent } from './change-event.types';

export interface OldestOpenTransactionRow {
  readonly oldestOpenTransactionId: string;
}

export interface ChangeLogRow extends ChangeEvent {
  readonly sequence: string;
}

export interface ChangeLogCursor {
  readonly oldestOpenTransactionId: string;
  readonly previousSequences: ReadonlySet<string>;
}

export interface ChangeLogFetchResult {
  readonly changes: readonly ChangeEvent[];
  readonly nextCursor: ChangeLogCursor;
}
