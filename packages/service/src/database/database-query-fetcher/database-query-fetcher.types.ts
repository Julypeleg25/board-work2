import type { Knex } from 'knex';
import type { WalPosition } from '../wal/wal-position.types';

export type DatabaseQueryCallback<TResult> = (transaction: Knex.Transaction) => Promise<TResult>;

export interface DatabaseQueryFetchOptions {
  readonly cancellationSignal?: AbortSignal;
  readonly requiredWalPosition?: WalPosition;
}

export interface DatabaseQueryFetchResult<TResult> {
  readonly queryResult: TResult;
  readonly readWalPosition: WalPosition;
  readonly queryWalPosition: WalPosition;
}
