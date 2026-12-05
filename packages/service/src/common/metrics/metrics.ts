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

export const incrementalBoardFetches = new Counter({
  name: 'eagles_bff_incremental_board_fetches_total',
  help: 'Fetches of incrementally maintained boards: full membership reads and reads of changed eagles only.',
  labelNames: ['mode'] as const,
  registers: [metricsRegistry],
});

export const incrementalBoardDeltaEagles = new Counter({
  name: 'eagles_bff_incremental_board_delta_eagles_total',
  help: 'Changed eagles read by delta fetches of incrementally maintained boards.',
  registers: [metricsRegistry],
});

export const incrementalBoardMembers = new Gauge({
  name: 'eagles_bff_incremental_board_members',
  help: 'Board members held in memory by incrementally maintained boards, displayed or not.',
  registers: [metricsRegistry],
});

export const incrementalBoardShadowChecks = new Counter({
  name: 'eagles_bff_incremental_board_shadow_checks_total',
  help: 'Comparisons of an incrementally maintained result with the full board statement in the same snapshot.',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

export const boardUpdateEvents = new Counter({
  name: 'eagles_bff_board_update_events_total',
  help: 'Messages sent on board updates streams: complete snapshots and deltas.',
  labelNames: ['kind'] as const,
  registers: [metricsRegistry],
});

export const boardRowFetches = new Counter({
  name: 'eagles_bff_board_row_fetches_total',
  help: 'Reads for boards built by the client: full snapshots, reads of changed eagles, and reads that asked every subscriber for a new snapshot.',
  labelNames: ['mode'] as const,
  registers: [metricsRegistry],
});

export const boardRowsSent = new Counter({
  name: 'eagles_bff_board_rows_sent_total',
  help: 'Rows sent on board rows streams, by message kind, and ids sent for removal.',
  labelNames: ['kind'] as const,
  registers: [metricsRegistry],
});
