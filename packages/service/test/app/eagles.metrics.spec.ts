import type { Knex } from 'knex';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerEaglesMetrics } from '../../src/app/eagles.metrics';
import type { SharedBoardSelections } from '../../src/board/shared-queries/shared-board-selections';
import type { SharedQueryRegistry } from '../../src/board/shared-queries/shared-query-registry';
import { metricsRegistry } from '../../src/common/metrics/metrics.registry';
import type { DatabaseChangeMonitor } from '../../src/database/change-log/database-change-monitor';
import type { EagleRowSync } from '../../src/database/eagle-row-sync/eagle-row-sync';
import type { EagleSyncQueueStats } from '../../src/database/eagle-row-sync/eagle-row-sync.types';
import type { EntityDataVersionSubscriptions } from '../../src/eagles/entities/entity-data-version-subscriptions';

const state = {
  syncQueueStats: undefined as EagleSyncQueueStats | undefined,
  isChangePollingAvailable: false,
  countQueries: { queryCount: 0, listenerCount: 0 },
};

const getMetricValues = async (metricName: string) => {
  const { values } = await metricsRegistry.getSingleMetric(metricName)!.get();

  return values.map(({ labels, value }) => ({ labels, value }));
};

const getMetricValue = async (metricName: string) => (await getMetricValues(metricName))[0].value;

describe('registerEaglesMetrics', () => {
  beforeAll(() => {
    registerEaglesMetrics(
      { isChangePollingAvailable: () => state.isChangePollingAvailable } as unknown as DatabaseChangeMonitor,
      {
        getQueryAndListenerCounts: () => ({
          board: { queryCount: 1, listenerCount: 4 },
          count: state.countQueries,
          filter_options: { queryCount: 0, listenerCount: 0 },
        }),
      } as unknown as SharedQueryRegistry,
      { selectionCount: 3 } as unknown as SharedBoardSelections,
      { openStreamCount: 2, entitySubscriptionCount: 9 } as unknown as EntityDataVersionSubscriptions,
      { client: { pool: { numUsed: () => 5, numPendingAcquires: () => 1 } } } as unknown as Knex,
      { getSyncQueueStats: () => state.syncQueueStats } as unknown as EagleRowSync,
    );
  });

  it('reports the sync queue as unknown until its stats were read', async () => {
    state.syncQueueStats = undefined;

    expect(await getMetricValue('eagles_bff_eagle_row_sync_queued_rows')).toBeNaN();
    expect(await getMetricValue('eagles_bff_eagle_row_sync_failed_rows')).toBeNaN();
    expect(await getMetricValue('eagles_bff_eagle_row_sync_oldest_non_failed_row_age_seconds')).toBeNaN();
  });

  it('reports the sync queue stats, with age zero when no row is waiting', async () => {
    state.syncQueueStats = { queuedRowCount: 7, failedRowCount: 2, oldestNonFailedRowAgeSeconds: 12 };

    expect(await getMetricValue('eagles_bff_eagle_row_sync_queued_rows')).toBe(7);
    expect(await getMetricValue('eagles_bff_eagle_row_sync_failed_rows')).toBe(2);
    expect(await getMetricValue('eagles_bff_eagle_row_sync_oldest_non_failed_row_age_seconds')).toBe(12);

    state.syncQueueStats = { queuedRowCount: 2, failedRowCount: 2, oldestNonFailedRowAgeSeconds: null };

    expect(await getMetricValue('eagles_bff_eagle_row_sync_oldest_non_failed_row_age_seconds')).toBe(0);
  });

  it('reports shared queries and their subscriptions by kind, with the current values on every scrape', async () => {
    state.countQueries = { queryCount: 2, listenerCount: 6 };

    expect(await getMetricValues('eagles_bff_active_shared_queries')).toEqual([
      { labels: { kind: 'board' }, value: 1 },
      { labels: { kind: 'count' }, value: 2 },
      { labels: { kind: 'filter_options' }, value: 0 },
    ]);

    state.countQueries = { queryCount: 1, listenerCount: 3 };

    expect(await getMetricValues('eagles_bff_shared_query_subscriptions')).toEqual([
      { labels: { kind: 'board' }, value: 4 },
      { labels: { kind: 'count' }, value: 3 },
      { labels: { kind: 'filter_options' }, value: 0 },
    ]);
  });

  it('reports change polling availability as 1 or 0', async () => {
    state.isChangePollingAvailable = false;
    expect(await getMetricValue('eagles_bff_database_change_polling_available')).toBe(0);

    state.isChangePollingAvailable = true;
    expect(await getMetricValue('eagles_bff_database_change_polling_available')).toBe(1);
  });

  it('reports selections, entity streams and read connection use', async () => {
    expect(await getMetricValue('eagles_bff_retained_shared_selections')).toBe(3);
    expect(await getMetricValue('eagles_bff_entity_version_streams')).toBe(2);
    expect(await getMetricValue('eagles_bff_entity_version_subscriptions')).toBe(9);
    expect(await getMetricValue('eagles_bff_active_read_connections')).toBe(5);
    expect(await getMetricValue('eagles_bff_pending_read_acquisitions')).toBe(1);
  });
});
