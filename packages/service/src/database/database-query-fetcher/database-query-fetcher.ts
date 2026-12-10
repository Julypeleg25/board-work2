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

      const initialResult = await this.fetchIfWalPositionReached(
        queryCallback,
        requiredWalPosition,
        cancellationSignal,
      );
      if (initialResult) return initialResult;

      const retryUntil = performance.now() + WAL_POSITION_RETRY_TIMEOUT_MS;

      while (performance.now() < retryUntil) {
        await delay(WAL_POSITION_RETRY_DELAY_MS, undefined, { signal: cancellationSignal });

        const retryResult = await this.fetchIfWalPositionReached(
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

  private async fetchIfWalPositionReached<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
    cancellationSignal: AbortSignal,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
    const fetchResult = await withDatabaseConnection(
      this.readDatabasePool,
      cancellationSignal,
      (connection) => this.checkWalPositionAndFetch(connection, queryCallback, requiredWalPosition),
    );
    cancellationSignal.throwIfAborted();

    if (fetchResult) {
      this.throwIfWalSourceChanged(fetchResult.readWalPosition.walSourceId);
    }

    return fetchResult;
  }

  private async checkWalPositionAndFetch<TResult>(
    connection: Client,
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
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

  private throwIfWalSourceChanged(walSourceId: string): void {
    if (!this.databaseChangeMonitor.isCurrentWalSource(walSourceId)) {
      throw new DatabaseReadError(
        DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
        'Database WAL history is not current',
      );
    }
  }
}
