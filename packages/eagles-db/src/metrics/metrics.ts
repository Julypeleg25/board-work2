import { Counter, Gauge, Histogram } from 'prom-client';
import { JOB_BATCH_DURATION_BUCKETS_SECONDS } from './metrics.constants';
import { metricsRegistry } from './metrics.registry';

export const leaderMetric = new Gauge({
  name: 'eagles_db_leader',
  help: 'Whether this instance is the leader of the reality and runs its maintenance jobs: 1 or 0.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const jobBatchDurationMetric = new Histogram({
  name: 'eagles_db_job_batch_duration_seconds',
  help: 'Duration in seconds of each batch of a maintenance job.',
  labelNames: ['reality', 'job'] as const,
  buckets: JOB_BATCH_DURATION_BUCKETS_SECONDS,
  registers: [metricsRegistry],
});

export const jobHandledRowsMetric = new Counter({
  name: 'eagles_db_job_handled_rows_total',
  help: 'Number of rows handled by a maintenance job: queue rows synced, or change-log rows deleted.',
  labelNames: ['reality', 'job'] as const,
  registers: [metricsRegistry],
});

export const jobFailureCountMetric = new Counter({
  name: 'eagles_db_job_failures_total',
  help: 'Number of batches of a maintenance job that failed.',
  labelNames: ['reality', 'job'] as const,
  registers: [metricsRegistry],
});

export const checkPassedMetric = new Gauge({
  name: 'eagles_db_check_passed',
  help: 'Result of each check of the last verify: 1 passed, 0 failed.',
  labelNames: ['reality', 'check'] as const,
  registers: [metricsRegistry],
});

export const queueRowsMetric = new Gauge({
  name: 'eagles_db_queue_rows',
  help: 'Number of rows in the sync queue at the last verify: all queued rows, and those that failed before.',
  labelNames: ['reality', 'state'] as const,
  registers: [metricsRegistry],
});

export const queueOldestAgeMetric = new Gauge({
  name: 'eagles_db_queue_oldest_age_seconds',
  help: 'Age in seconds of the oldest row in the sync queue at the last verify; 0 when the queue is empty.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});
