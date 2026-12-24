import type { Knex } from 'knex';

export type DatabaseQueryCallback<TResult> = (transaction: Knex.Transaction) => Promise<TResult>;

export type DatabaseQueryFetchAttempt<TResult> =
  | { readonly isFetched: true; readonly queryResult: TResult }
  | { readonly isFetched: false; readonly replayedLsn: string };
