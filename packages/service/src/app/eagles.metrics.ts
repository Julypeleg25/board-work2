import type { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import type { Knex } from 'knex';
import type { EntityVersionSubscriptions } from '../eagles/entities/entity-version-subscriptions';
import type { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { registerGaugeWithCollector } from '../common/metrics/metrics.utils';
import type { KnexClientWithPool } from './eagles.metrics.types';

export const registerEaglesMetrics = (
  databaseChangeMonitor: DatabaseChangeMonitor,
  sharedQueryRegistry: SharedQueryRegistry,
  entityVersionSubscriptions: EntityVersionSubscriptions,
  readDatabasePool: Knex,
): void => {
  const readDatabaseClient = readDatabasePool.client as KnexClientWithPool;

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
