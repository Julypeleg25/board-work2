import { Counter, Gauge } from 'prom-client';
import { metricsRegistry } from './metrics.registry';

export const syncQueueRowsMetric = new Gauge({
  name: 'board_db_sync_queue_rows',
  help: 'Rows in the eagle sync queue after the last run of the queue drain, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const syncQueueFailedRowsMetric = new Gauge({
  name: 'board_db_sync_queue_failed_rows',
  help: 'Rows in the eagle sync queue whose sync failed at least once, after the last run of the queue drain, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const syncQueueOldestWaitingSecondsMetric = new Gauge({
  name: 'board_db_sync_queue_oldest_waiting_seconds',
  help: 'Age in seconds of the oldest queue row that has not failed, after the last run of the queue drain, by reality; 0 when none waits.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const missingSourceTriggersMetric = new Gauge({
  name: 'board_db_missing_source_triggers',
  help: 'Board triggers that are missing on the source tables at the last run of the source tables report, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const missingSourceIndexesMetric = new Gauge({
  name: 'board_db_missing_source_indexes',
  help: 'Lookups of the board in the source tables that no index serves, at the last run of the source tables report, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const jobFailureCountMetric = new Counter({
  name: 'board_db_job_failures_total',
  help: 'Number of failed runs of a job, by reality and job.',
  labelNames: ['reality', 'job'] as const,
  registers: [metricsRegistry],
});
