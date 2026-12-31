import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_READ_POOL } from './database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../common/shutdown.tokens';
import { queryFetchDurationMetric } from '../common/metrics/metrics';
import type { DatabaseQueryCallback } from './database-connection.types';
import { withReadOnlyTransaction } from './database-connection.utils';

@Injectable()
export class DatabaseQueryFetcher {
  constructor(
    @Inject(DATABASE_READ_POOL) private readonly readDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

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
      const queryResult = await withReadOnlyTransaction(
        this.readDatabasePool,
        cancellationSignal,
        queryCallback,
      );
      recordFetchDuration({ status: 'ok' });

      return queryResult;
    } catch (error) {
      recordFetchDuration({ status: cancellationSignal.aborted ? 'read_cancelled' : 'error' });

      throw error;
    }
  }
}
