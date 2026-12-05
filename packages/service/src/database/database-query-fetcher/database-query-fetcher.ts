import { setTimeout as delay } from 'node:timers/promises';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import type { DatabaseChangeMonitor } from '../change-log/database-change-monitor';
import { withDatabaseConnection } from '../database-connection.utils';
import {
  DATABASE_READ_ERROR_REASON,
  createDatabaseReadCancellationError,
  DatabaseReadError,
  getDatabaseReadErrorReason,
} from '../database-read.errors';
import type {
  DatabaseQueryCallback,
  DatabaseQueryFetchOptions,
  DatabaseQueryFetchResult,
} from './database-query-fetcher.types';
import { readDatabaseWalPosition, readQueryWalPosition } from '../wal/database-wal-state';
import { hasReachedWalPosition, getRequiredWalPosition } from '../wal/wal-position.utils';
import type { WalPosition } from '../wal/wal-position.types';
import {
  WAL_POSITION_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_TIMEOUT_MS,
} from './database-query-fetcher.constants';

/** Fetches read-only results after confirming the read database has reached the required WAL position. */
export class DatabaseQueryFetcher {
  constructor(
    private readonly readDatabasePool: Knex,
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  async fetchQueryResult<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    options: DatabaseQueryFetchOptions = {},
  ): Promise<TResult> {
    const { queryResult } = await this.fetchQueryResultWithWalPositions(queryCallback, options);

    return queryResult;
  }

  /** Shared queries use the sampled WAL positions to decide which later updates require another fetch. */
  async fetchQueryResultWithWalPositions<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    options: DatabaseQueryFetchOptions = {},
  ): Promise<DatabaseQueryFetchResult<TResult>> {
    const cancellationSignal = options.cancellationSignal
      ? AbortSignal.any([options.cancellationSignal, this.shutdownSignal])
      : this.shutdownSignal;

    try {
      cancellationSignal.throwIfAborted();
      const lastNotifiedWalPosition = this.databaseChangeMonitor.getLastNotifiedWalPosition();

      if (!lastNotifiedWalPosition) {
        throw new DatabaseReadError(
          DATABASE_READ_ERROR_REASON.CHANGE_TRACKING_UNAVAILABLE,
          'Database change WAL position is unavailable',
        );
      }

      const requiredWalPosition = getRequiredWalPosition(
        options.requiredWalPosition,
        lastNotifiedWalPosition,
      );

      const initialResult = await this.attemptFetch(
        queryCallback,
        requiredWalPosition,
        cancellationSignal,
      );
      if (initialResult) return initialResult;

      // Start the retry window after the initial attempt returns no usable WAL position. Its deadline is checked
      // before each delay, so the final delay and read can extend beyond it.
      const retryUntil = performance.now() + WAL_POSITION_RETRY_TIMEOUT_MS;

      while (performance.now() < retryUntil) {
        await delay(WAL_POSITION_RETRY_DELAY_MS, undefined, { signal: cancellationSignal });

        const retryResult = await this.attemptFetch(
          queryCallback,
          requiredWalPosition,
          cancellationSignal,
        );
        if (retryResult) return retryResult;
      }

      throw new DatabaseReadError(
        DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING,
        'Read database did not reach the required WAL position in time',
      );
    } catch (error) {
      if (
        cancellationSignal.aborted &&
        getDatabaseReadErrorReason(error) !== DATABASE_READ_ERROR_REASON.READ_CANCELLED
      ) {
        throw createDatabaseReadCancellationError(error);
      }

      throw error;
    }
  }

  /** One read attempt; undefined means requiredWalPosition could not yet be verified. Errors are not retried here. */
  private async attemptFetch<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
    cancellationSignal: AbortSignal,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
    const fetchResult = await withDatabaseConnection(
      this.readDatabasePool,
      cancellationSignal,
      (connection) => this.fetchOnConnection(connection, queryCallback, requiredWalPosition),
    );
    cancellationSignal.throwIfAborted();

    if (fetchResult) {
      // Connection cleanup is asynchronous too: the WAL source must still be current once it is done.
      this.throwIfWalSourceChanged(fetchResult.readWalPosition.walSourceId);
    }

    return fetchResult;
  }

  private async fetchOnConnection<TResult>(
    connection: Client,
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
    // The pre-transaction WAL check and the snapshot must use the same physical PostgreSQL session.
    const readWalPosition = await readDatabaseWalPosition(connection);
    if (!readWalPosition) return undefined;

    this.throwIfWalSourceChanged(readWalPosition.walSourceId);

    if (!hasReachedWalPosition(readWalPosition, requiredWalPosition)) return undefined;

    return this.readDatabasePool.transaction(
      async (transaction) => {
        const queryWalPosition = await readQueryWalPosition(transaction, readWalPosition.walSourceId);
        const queryResult = await queryCallback(transaction);

        return { queryResult, readWalPosition, queryWalPosition };
      },
      { isolationLevel: 'repeatable read', readOnly: true, connection },
    );
  }

  /** Rejects results from a WAL source the change monitor no longer accepts; different sources cannot be compared. */
  private throwIfWalSourceChanged(walSourceId: string): void {
    if (!this.databaseChangeMonitor.isCurrentWalSource(walSourceId)) {
      throw new DatabaseReadError(
        DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
        'Database WAL history is not current',
      );
    }
  }
}
