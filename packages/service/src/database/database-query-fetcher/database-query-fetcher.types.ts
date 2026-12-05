import type { Knex } from 'knex';
import type { WalPosition } from '../wal/wal-position.types';

export type DatabaseQueryCallback<TResult> = (transaction: Knex.Transaction) => Promise<TResult>;

export interface DatabaseQueryFetchOptions {
  readonly cancellationSignal?: AbortSignal;
  /** A position the snapshot must include along with every update sent to listeners. */
  readonly requiredWalPosition?: WalPosition;
}

/** A query result with conservative lower and upper WAL visibility boundaries. */
export interface DatabaseQueryFetchResult<TResult> {
  readonly queryResult: TResult;
  /** Read-database replay position sampled before opening the transaction; a lower visibility boundary. */
  readonly readWalPosition: WalPosition;
  /** Read-database replay position sampled by the transaction's first statement; an upper boundary for its snapshot. */
  readonly queryWalPosition: WalPosition;
}
