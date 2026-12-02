import { setTimeout as delay } from 'node:timers/promises';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import type { DatabaseChangeMonitor } from '../change-log/database-change-monitor';
import { withDatabaseConnection } from '../database-connection.utils';
import { DATABASE_READ_FAILURE_REASON } from '../database-read.errors.constants';
import {
  createDatabaseReadCancelledError,
  DatabaseReadError,
  getDatabaseReadFailureReason,
} from '../database-read.errors';
import type {
  DatabaseQueryCallback,
  DatabaseQueryFetchOptions,
  DatabaseQueryFetchResult,
} from './database-query-fetcher.types';
import { readDatabaseWalPosition, readQueryWalPosition } from '../wal/database-wal-state';
import { hasReachedWalPosition, getRequiredWalPosition } from '../wal/wal-position.utils';
import type { WalPosition } from '../wal/wal-position.types';
import { REPLICA_LAG_TIMEOUT_MS, REPLICA_LAG_RETRY_DELAY_MS } from './database-query-fetcher.constants';

/** Fetches read-only snapshot query results from a standby that applied every change already sent to listeners. */
export class DatabaseQueryFetcher {
  constructor(
    private readonly readDatabasePool: Knex,
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  async fetchQueryResult<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    fetchOptions: DatabaseQueryFetchOptions = {},
  ): Promise<TResult> {
    const { queryResult } = await this.fetchQueryResultWithWalPositions(queryCallback, fetchOptions);

    return queryResult;
  }

  /** Shared queries use the sampled WAL positions to decide which later updates require another fetch. */
  async fetchQueryResultWithWalPositions<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    {
      cancellationSignal: requestCancellationSignal,
      requiredWalPosition: requestedWalPosition,
    }: DatabaseQueryFetchOptions = {},
  ): Promise<DatabaseQueryFetchResult<TResult>> {
    const cancellationSignal = requestCancellationSignal
      ? AbortSignal.any([requestCancellationSignal, this.shutdownSignal])
      : this.shutdownSignal;

    try {
      cancellationSignal.throwIfAborted();
      const lastNotifiedWalPosition = this.databaseChangeMonitor.getLastNotifiedWalPosition();

      if (!lastNotifiedWalPosition) {
        throw new DatabaseReadError(
          DATABASE_READ_FAILURE_REASON.CHANGE_TRACKING_UNAVAILABLE,
          'Database change WAL position is unavailable',
        );
      }

      const requiredWalPosition = getRequiredWalPosition(requestedWalPosition, lastNotifiedWalPosition);
      const tryFetch = () => this.tryFetchUnlessReplicaLags(queryCallback, requiredWalPosition, cancellationSignal);

      const firstResult = await tryFetch();
      if (firstResult) return firstResult;

      // The replica lags behind: retry until it reaches the position, measured from this first miss.
      const replicaLagDeadline = performance.now() + REPLICA_LAG_TIMEOUT_MS;

      while (performance.now() < replicaLagDeadline) {
        await delay(REPLICA_LAG_RETRY_DELAY_MS, undefined, { signal: cancellationSignal });

        const retryResult = await tryFetch();
        if (retryResult) return retryResult;
      }

      throw new DatabaseReadError(
        DATABASE_READ_FAILURE_REASON.READ_DATABASE_LAGGING,
        'Read database did not reach the required WAL position in time',
      );
    } catch (error) {
      if (
        cancellationSignal.aborted &&
        getDatabaseReadFailureReason(error) !== DATABASE_READ_FAILURE_REASON.READ_CANCELLED
      ) {
        throw createDatabaseReadCancelledError(error);
      }

      throw error;
    }
  }

  /** One read attempt; undefined when the replica has not yet replayed up to the required WAL position. */
  private async tryFetchUnlessReplicaLags<TResult>(
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
    cancellationSignal: AbortSignal,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
    const fetchResult = await withDatabaseConnection(this.readDatabasePool, cancellationSignal, (connection) =>
      this.fetchOnConnection(connection, queryCallback, requiredWalPosition),
    );
    cancellationSignal.throwIfAborted();

    if (fetchResult) {
      // Connection cleanup is asynchronous too: the history must still be current once it is done.
      this.throwIfWalHistoryChanged(fetchResult.readWalPosition.walHistoryId);
    }

    return fetchResult;
  }

  private async fetchOnConnection<TResult>(
    connection: Client,
    queryCallback: DatabaseQueryCallback<TResult>,
    requiredWalPosition: WalPosition,
  ): Promise<DatabaseQueryFetchResult<TResult> | undefined> {
    // The replication check and the snapshot must use the same physical PostgreSQL session.
    const readWalPosition = await readDatabaseWalPosition(connection);
    if (!readWalPosition) return undefined;

    this.throwIfWalHistoryChanged(readWalPosition.walHistoryId);

    if (!hasReachedWalPosition(readWalPosition, requiredWalPosition)) return undefined;

    return this.readDatabasePool.transaction(
      async (transaction) => {
        const queryWalPosition = await readQueryWalPosition(transaction, readWalPosition.walHistoryId);
        const queryResult = await queryCallback(transaction);

        return { queryResult, readWalPosition, queryWalPosition };
      },
      { isolationLevel: 'repeatable read', readOnly: true, connection },
    );
  }

  /**
   * Fails the read when the database it came from no longer has the WAL history (system and timeline) the change
   * monitor follows, for example after a failover. Positions from another history cannot be compared, so the result
   * cannot be tied to the change log. The monitor reports the change and liveness restarts the pod.
   */
  private throwIfWalHistoryChanged(walHistoryId: string): void {
    if (!this.databaseChangeMonitor.isCurrentWalHistory(walHistoryId)) {
      throw new DatabaseReadError(
        DATABASE_READ_FAILURE_REASON.DATABASE_SOURCE_CHANGED,
        'Database WAL history is not current',
      );
    }
  }
}
