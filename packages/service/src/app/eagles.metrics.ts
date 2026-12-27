import type { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import type { Knex } from 'knex';
import type { EntityVersionSubscriptions } from '../eagles/entities/entity-version-subscriptions';
import type { EagleSyncQueueMonitor } from '../database/eagle-sync-queue/eagle-sync-queue-monitor';
import type { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { registerGaugeWithCollector } from '../common/metrics/metrics.utils';
import type { KnexClientWithPool } from './eagles.metrics.types';

export const registerEaglesMetrics = (
  databaseChangeMonitor: DatabaseChangeMonitor,
  sharedQueryRegistry: SharedQueryRegistry,
  entityVersionSubscriptions: EntityVersionSubscriptions,
  readDatabasePool: Knex,
  eagleSyncQueueMonitor: EagleSyncQueueMonitor,
): void => {
  const readDatabaseClient = readDatabasePool.client as KnexClientWithPool;

  registerGaugeWithCollector(
    'eagles_bff_eagle_row_sync_queued_rows',
    'Number of rows in the eagle row sync queue at the last stats fetch; NaN before the first fetch and after a failed one.',
    [],
    (recordValue) => recordValue({}, eagleSyncQueueMonitor.getSyncQueueStats()?.queuedRowCount ?? Number.NaN),
  );
  registerGaugeWithCollector(
    'eagles_bff_eagle_row_sync_failed_rows',
    'Number of queued rows with at least one failed sync attempt at the last stats fetch; NaN before the first fetch and after a failed one.',
    [],
    (recordValue) => recordValue({}, eagleSyncQueueMonitor.getSyncQueueStats()?.failedRowCount ?? Number.NaN),
  );
  registerGaugeWithCollector(
    'eagles_bff_eagle_row_sync_oldest_non_failed_row_age_seconds',
    'Age in seconds of the oldest queued row without a failed attempt at the last stats fetch; zero when none, NaN before the first fetch and after a failed one.',
    [],
    (recordValue) => {
      const syncQueueStats = eagleSyncQueueMonitor.getSyncQueueStats();
      recordValue({}, syncQueueStats ? (syncQueueStats.oldestNonFailedRowAgeSeconds ?? 0) : Number.NaN);
    },
  );
  registerGaugeWithCollector(
    'eagles_bff_active_shared_queries',
    'Active shared queries on this process, by kind.',
    ['kind'],
    (recordValue) => {
      for (const [kind, counts] of Object.entries(sharedQueryRegistry.getQueryAndListenerCounts())) {
        recordValue({ kind }, counts.queryCount);
      }
    },
  );
  registerGaugeWithCollector(
    'eagles_bff_shared_query_subscriptions',
    'Subscriptions to shared queries on this process, by kind.',
    ['kind'],
    (recordValue) => {
      for (const [kind, counts] of Object.entries(sharedQueryRegistry.getQueryAndListenerCounts())) {
        recordValue({ kind }, counts.listenerCount);
      }
    },
  );
  registerGaugeWithCollector(
    'eagles_bff_entity_version_streams',
    'Open entity-version streams on this process.',
    [],
    (recordValue) => recordValue({}, entityVersionSubscriptions.getOpenStreamCount()),
  );
  registerGaugeWithCollector(
    'eagles_bff_entity_version_subscriptions',
    'Watched entity-to-connection relationships on this process; an entity watched by two connections counts twice.',
    [],
    (recordValue) => recordValue({}, entityVersionSubscriptions.getEntitySubscriptionCount()),
  );
  registerGaugeWithCollector(
    'eagles_bff_database_change_polling_available',
    'Whether database change monitoring is available: 1 after a successful poll, 0 otherwise.',
    [],
    (recordValue) => recordValue({}, databaseChangeMonitor.getIsChangePollingAvailable() ? 1 : 0),
  );
  registerGaugeWithCollector(
    'eagles_bff_active_read_connections',
    'Read-database physical connections currently borrowed by this process.',
    [],
    (recordValue) => {
      recordValue({}, readDatabaseClient.pool.numUsed());
    },
  );
  registerGaugeWithCollector(
    'eagles_bff_pending_read_acquisitions',
    'Read-database connection acquisitions waiting in the native pool on this process.',
    [],
    (recordValue) => {
      recordValue({}, readDatabaseClient.pool.numPendingAcquires());
    },
  );
};
