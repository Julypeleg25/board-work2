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
  /** WAL position verified before opening the transaction: a conservative lower visibility boundary. */
  readonly readWalPosition: WalPosition;
  /** WAL position sampled when establishing the query's snapshot: a conservative upper visibility boundary. */
  readonly queryWalPosition: WalPosition;
}
