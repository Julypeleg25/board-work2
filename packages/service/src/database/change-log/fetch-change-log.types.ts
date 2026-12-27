import type { ChangeEvent } from './change-event.types';

export interface ChangeLogCursor {
  readonly oldestOpenTransactionId: string;
  readonly previousSequences: ReadonlySet<string>;
}

export interface ChangeLogFetchResult {
  readonly changes: readonly ChangeEvent[];
  readonly nextCursor: ChangeLogCursor;
}
