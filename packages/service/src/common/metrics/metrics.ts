import { Counter, Gauge, Histogram } from 'prom-client';
import { CHANGE_POLL_STATUS } from '../../database/change-log/database-change-monitor.constants';
import { CHANGE_POLL_DURATION_BUCKETS_SECONDS, FETCH_DURATION_BUCKETS_SECONDS } from './metrics.constants';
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

export const boardQueryFetchDurationMetric = new Histogram({
  name: 'eagles_bff_board_query_fetch_duration_seconds',
  help: 'Duration in seconds of board, count, and filter-options query fetches, by query kind and status.',
  labelNames: ['kind', 'status'] as const,
  buckets: FETCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const entityVersionFetchDurationMetric = new Histogram({
  name: 'eagles_bff_entity_version_fetch_duration_seconds',
  help: 'Duration in seconds of watched entity-version fetch attempts, by status.',
  labelNames: ['status'] as const,
  buckets: FETCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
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
