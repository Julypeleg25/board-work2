import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import { DATABASE_READ_POOL } from '../../app/database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../app/eagles.tokens';
import { MILLISECONDS_PER_SECOND } from '../../common/time.constants';
import { readDatabaseWalWaitDurationMetric, queryFetchDurationMetric } from '../../common/metrics/metrics';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { DatabaseChangeMonitor } from '../change-log/database-change-monitor';
import { withDatabaseConnection } from '../database-connection.utils';
import {
  DATABASE_READ_ERROR_REASON,
  DatabaseReadError,
  getDatabaseReadErrorReason,
} from '../database-read.errors';
import type { DatabaseQueryCallback, DatabaseQueryFetchAttempt } from './database-query-fetcher.types';
import { readDatabaseWalState, readReplayedWalLsn } from '../wal/wal-lsn.queries';
import {
  READ_DATABASE_CHECK_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_TIMEOUT_MS,
} from './database-query-fetcher.constants';

const logger = new Logger('DatabaseQueryFetcher');

@Injectable()
export class DatabaseQueryFetcher {
  private isReadDatabaseAvailable = false;

  constructor(
    @Inject(DATABASE_READ_POOL) private readonly readDatabasePool: Knex,
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  getIsReadDatabaseAvailable(): boolean {
    return this.isReadDatabaseAvailable;
  }

  async updateIsReadDatabaseAvailable(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      try {
        const replayedLsn = await withDatabaseConnection(
          this.readDatabasePool,
          this.shutdownSignal,
          readReplayedWalLsn,
        );
        this.isReadDatabaseAvailable = true;
        logger.log({ message: 'Read database is available', lsn: replayedLsn });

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
    callerCancellationSignal?: AbortSignal,
  ): Promise<TResult> {
    const recordFetchDuration = queryFetchDurationMetric.startTimer({ query: queryName });
    const cancellationSignal = callerCancellationSignal
      ? AbortSignal.any([callerCancellationSignal, this.shutdownSignal])
      : this.shutdownSignal;

    try {
      const queryResult = await this.fetchAfterLatestChangeIsReplayed(queryCallback, cancellationSignal);
      recordFetchDuration({ status: 'ok' });

      return queryResult;
    } catch (error) {
      const readError = cancellationSignal.aborted
        ? new DatabaseReadError(DATABASE_READ_ERROR_REASON.READ_CANCELLED, 'Database read cancelled', {
            cause: error,
          })
        : error;

      recordFetchDuration({ status: getDatabaseReadErrorReason(readError) ?? 'error' });
      throw readError;
    }
  }

  private async fetchAfterLatestChangeIsReplayed<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    cancellationSignal: AbortSignal,
  ): Promise<TResult> {
    const requiredLsn = this.databaseChangeMonitor.getLatestChangeLsn()!;
    const walWaitStartedAt = performance.now();
    let walWaitDurationSeconds = 0;

    for (;;) {
      const fetchAttempt = await withDatabaseConnection(
        this.readDatabasePool,
        cancellationSignal,
        (connection) => this.fetchIfRequiredLsnIsReplayed(connection, queryCallback, requiredLsn),
      );
      cancellationSignal.throwIfAborted();

      if (fetchAttempt.isFetched) {
        readDatabaseWalWaitDurationMetric.observe(walWaitDurationSeconds);

        return fetchAttempt.queryResult;
      }
      if (performance.now() - walWaitStartedAt >= WAL_POSITION_RETRY_TIMEOUT_MS) {
        throw new DatabaseReadError(
          DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING,
          'Read database did not replay the latest change in time',
          {
            details: {
              requiredLsn,
              replayedLsn: fetchAttempt.replayedLsn,
              waitedMs: WAL_POSITION_RETRY_TIMEOUT_MS,
            },
          },
        );
      }

      await delay(WAL_POSITION_RETRY_DELAY_MS, undefined, { signal: cancellationSignal });
      walWaitDurationSeconds = (performance.now() - walWaitStartedAt) / MILLISECONDS_PER_SECOND;
    }
  }

  private async fetchIfRequiredLsnIsReplayed<TResult>(
    connection: Client,
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredLsn: string,
  ): Promise<DatabaseQueryFetchAttempt<TResult>> {
    const { replayedLsn, isRequiredLsnReplayed } = await readDatabaseWalState(connection, requiredLsn);

    if (!isRequiredLsnReplayed) return { isFetched: false, replayedLsn };

    const queryResult = await this.readDatabasePool.transaction(queryCallback, {
      isolationLevel: 'repeatable read',
      readOnly: true,
      connection,
    });

    return { isFetched: true, queryResult };
  }
}
