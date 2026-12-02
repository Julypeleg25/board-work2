// Used only for metrics collection.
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

export const boardFetchDuration = new Histogram({
  name: 'eagles_bff_board_query_duration_seconds',
  help: 'Total duration of board, count and filter-options fetches.',
  labelNames: ['kind', 'outcome'] as const,
  buckets: FETCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const entityVersionFetchDuration = new Histogram({
  name: 'eagles_bff_entity_version_fetch_duration_seconds',
  help: 'Total duration of watched entity-version fetches.',
  labelNames: ['outcome'] as const,
  buckets: FETCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const databaseChangePollDuration = new Histogram({
  name: 'eagles_bff_database_change_poll_duration_seconds',
  help: 'Total duration of change-log polling attempts.',
  buckets: CHANGE_POLL_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const databaseChangePollCount = new Counter({
  name: 'eagles_bff_database_change_polls_total',
  help: 'Change-log polling attempts by status.',
  labelNames: ['status'] as const,
  registers: [metricsRegistry],
});

for (const status of Object.values(CHANGE_POLL_STATUS)) {
  databaseChangePollCount.inc({ status }, 0);
}
