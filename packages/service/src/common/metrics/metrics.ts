import { Counter, Gauge, Histogram } from 'prom-client';
import { CHANGE_POLL_STATUS } from '../../database/change-log/database-change-monitor.constants';
import {
  CHANGE_POLL_DURATION_BUCKETS_SECONDS,
  FETCH_DURATION_BUCKETS_SECONDS,
  RESULT_ITEM_COUNT_BUCKETS,
  SELECTION_VALUE_COUNT_BUCKETS,
  WAL_WAIT_DURATION_BUCKETS_SECONDS,
} from './metrics.constants';
import { metricsRegistry } from './metrics.registry';

const BYTES_PER_KIBIBYTE = 1024;

new Gauge({
  name: 'eagles_bff_process_peak_rss_bytes',
  help: 'Operating-system peak resident memory of this process since startup, in bytes.',
  registers: [metricsRegistry],
  collect() {
    this.set(process.resourceUsage().maxRSS * BYTES_PER_KIBIBYTE);
  },
});

export const databaseChangePollDurationMetric = new Histogram({
  name: 'eagles_bff_database_change_poll_duration_seconds',
  help: 'Duration in seconds of each change-log polling attempt.',
  buckets: CHANGE_POLL_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const databaseChangePollCountMetric = new Counter({
  name: 'eagles_bff_database_change_polls_total',
  help: 'Number of change-log polling attempts by status.',
  labelNames: ['status'] as const,
  registers: [metricsRegistry],
});

for (const status of Object.values(CHANGE_POLL_STATUS)) {
  databaseChangePollCountMetric.inc({ status }, 0);
}

export const databaseChangeCountMetric = new Counter({
  name: 'eagles_bff_database_changes_total',
  help: 'Number of change-log rows read by change polling.',
  registers: [metricsRegistry],
});

export const databaseChangeDetectionDelayMetric = new Histogram({
  name: 'eagles_bff_database_change_detection_delay_seconds',
  help: 'Age in seconds of the oldest change in each poll that read changes, measured in the database from the start of the writing transaction.',
  buckets: CHANGE_POLL_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const sharedQueryFetchCountMetric = new Counter({
  name: 'eagles_bff_shared_query_fetches_total',
  help: 'Number of completed shared query fetches, by query kind and by whether the result changed; an unchanged result is not sent.',
  labelNames: ['kind', 'outcome'] as const,
  registers: [metricsRegistry],
});

export const sharedQueryRefreshDurationMetric = new Histogram({
  name: 'eagles_bff_shared_query_refresh_duration_seconds',
  help: 'Duration in seconds from a database change invalidating a shared query until its up-to-date result was fetched, by query kind.',
  labelNames: ['kind'] as const,
  buckets: FETCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const sharedQueryResultItemCountMetric = new Histogram({
  name: 'eagles_bff_shared_query_result_items',
  help: 'Number of items in each fetched shared query result, by query kind: eagles for a board, options for filter options.',
  labelNames: ['kind'] as const,
  buckets: RESULT_ITEM_COUNT_BUCKETS,
  registers: [metricsRegistry],
});

export const sharedQuerySelectionValueCountMetric = new Histogram({
  name: 'eagles_bff_shared_query_selection_values',
  help: 'Number of selected ids in the selection of each newly created shared query, by query kind.',
  labelNames: ['kind'] as const,
  buckets: SELECTION_VALUE_COUNT_BUCKETS,
  registers: [metricsRegistry],
});

export const subscriptionUpdateSentCountMetric = new Counter({
  name: 'eagles_bff_subscription_updates_sent_total',
  help: 'Number of updates handed to a client connection for sending, by kind: board, count, filter_options or entity_versions.',
  labelNames: ['kind'] as const,
  registers: [metricsRegistry],
});

export const readDatabaseWalWaitDurationMetric = new Histogram({
  name: 'eagles_bff_read_database_wal_wait_duration_seconds',
  help: 'Duration in seconds a read waited for the read database to reach the required WAL position; zero when it already had.',
  buckets: WAL_WAIT_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const queryFetchDurationMetric = new Histogram({
  name: 'eagles_bff_query_fetch_duration_seconds',
  help: 'Duration in seconds of each read-database query fetch, including the wait for the required WAL position, by query name and status.',
  labelNames: ['query', 'status'] as const,
  buckets: FETCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const webSocketConnectionOpenedCountMetric = new Counter({
  name: 'eagles_bff_websocket_connections_opened_total',
  help: 'Number of GraphQL WebSocket connections opened.',
  registers: [metricsRegistry],
});

export const webSocketConnectionClosedCountMetric = new Counter({
  name: 'eagles_bff_websocket_connections_closed_total',
  help: 'Number of GraphQL WebSocket connections closed, by WebSocket close code.',
  labelNames: ['code'] as const,
  registers: [metricsRegistry],
});
