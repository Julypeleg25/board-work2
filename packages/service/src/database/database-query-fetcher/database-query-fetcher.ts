import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import { MILLISECONDS_PER_SECOND } from '../../common/time.constants';
import { readDatabaseWalWaitDurationMetric, queryFetchDurationMetric } from '../../common/metrics/metrics';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import type { DatabaseChangeMonitor } from '../change-log/database-change-monitor';
import { withDatabaseConnection } from '../database-connection.utils';
import {
  DATABASE_READ_ERROR_REASON,
  DatabaseReadError,
  getDatabaseReadErrorReason,
} from '../database-read.errors';
import type {
  DatabaseQueryCallback,
  DatabaseQueryFetchOptions,
  DatabaseQueryFetchResult,
} from './database-query-fetcher.types';
import { readDatabaseWalPosition, readQueryWalPosition } from '../wal/database-wal-state.queries';
import { formatLsn, hasReachedWalPosition, getRequiredWalPosition } from '../wal/wal-position.utils';
import type { WalPosition } from '../wal/wal-position.types';
import {
  READ_DATABASE_CHECK_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_TIMEOUT_MS,
} from './database-query-fetcher.constants';

const logger = new Logger('DatabaseQueryFetcher');

export class DatabaseQueryFetcher {
  private isReadDatabaseAvailable = false;
  private latestReadWalPosition?: WalPosition;

  constructor(
    private readonly readDatabasePool: Knex,
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  getIsReadDatabaseAvailable(): boolean {
    return this.isReadDatabaseAvailable;
  }

  async updateIsReadDatabaseAvailable(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      try {
        const walPosition = await withDatabaseConnection(
          this.readDatabasePool,
          this.shutdownSignal,
          readDatabaseWalPosition,
        );
        this.isReadDatabaseAvailable = true;
        logger.log({
          message: 'Read database is available',
          walSourceId: walPosition.walSourceId,
          lsn: formatLsn(walPosition.lsn),
        });

        return;
      } catch (error) {
        if (this.shutdownSignal.aborted) return;

        logger.error({
          message: 'Reading the read database state failed',
          retryDelayMs: READ_DATABASE_CHECK_RETRY_DELAY_MS,
          error: getErrorInfo(error),
        });
        await delay(READ_DATABASE_CHECK_RETRY_DELAY_MS, undefined, { signal: this.shutdownSignal }).catch(
          () => undefined,
        );
      }
    }
  }

  async fetchQueryResult<TResult>(
    queryName: string,
    queryCallback: DatabaseQueryCallback<TResult>,
    options: DatabaseQueryFetchOptions = {},
  ): Promise<TResult> {
    const { queryResult } = await this.fetchQueryResultWithWalPositions(queryName, queryCallback, options);

    return queryResult;
  }

  async fetchQueryResultWithWalPositions<TResult>(
    queryName: string,
    queryCallback: DatabaseQueryCallback<TResult>,
    options: DatabaseQueryFetchOptions = {},
  ): Promise<DatabaseQueryFetchResult<TResult>> {
    const recordFetchDuration = queryFetchDurationMetric.startTimer({ query: queryName });

    try {
      const fetchResult = await this.fetchAtRequiredWalPosition(queryCallback, options);
      recordFetchDuration({ status: 'ok' });

      return fetchResult;
    } catch (error) {
      recordFetchDuration({ status: getDatabaseReadErrorReason(error) ?? 'error' });
      throw error;
    }
  }

  private async fetchAtRequiredWalPosition<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    options: DatabaseQueryFetchOptions,
  ): Promise<DatabaseQueryFetchResult<TResult>> {
    const cancellationSignal = options.cancellationSignal
      ? AbortSignal.any([options.cancellationSignal, this.shutdownSignal])
      : this.shutdownSignal;

    try {
      const requiredWalPosition = getRequiredWalPosition(
        options.requiredWalPosition,
        this.databaseChangeMonitor.getLastNotifiedWalPosition()!,
      );

      const walWaitStartedAt = performance.now();
      let walWaitDurationSeconds = 0;

      for (;;) {
        const fetchResult = await this.fetchIfWalPositionReached(
          queryCallback,
          requiredWalPosition,
          cancellationSignal,
        );
        if (fetchResult) {
          readDatabaseWalWaitDurationMetric.observe(walWaitDurationSeconds);

          return fetchResult;
        }
        if (performance.now() - walWaitStartedAt >= WAL_POSITION_RETRY_TIMEOUT_MS) break;

        await delay(WAL_POSITION_RETRY_DELAY_MS, undefined, { signal: cancellationSignal });
        walWaitDurationSeconds = (performance.now() - walWaitStartedAt) / MILLISECONDS_PER_SECOND;
      }

      throw new DatabaseReadError(
        DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING,
        'Read database did not reach the required WAL position in time',
        {
          details: {
            requiredLsn: formatLsn(requiredWalPosition.lsn),
            latestReadLsn: formatLsn(this.latestReadWalPosition!.lsn),
            waitedMs: WAL_POSITION_RETRY_TIMEOUT_MS,
          },
        },
      );
    } catch (error) {
      if (cancellationSignal.aborted) {
        throw new DatabaseReadError(DATABASE_READ_ERROR_REASON.READ_CANCELLED, 'Database read cancelled', {
          cause: error,
        });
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

    return fetchResult;
  }

  private async checkWalPositionAndFetch<TResult>(
    connection: Client,
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
    const readWalPosition = await readDatabaseWalPosition(connection);

    this.latestReadWalPosition = readWalPosition;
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
