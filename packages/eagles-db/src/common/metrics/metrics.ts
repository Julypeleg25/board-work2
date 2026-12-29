import { Counter, Gauge } from 'prom-client';
import { metricsRegistry } from './metrics.registry';

export const syncQueueRowsMetric = new Gauge({
  name: 'eagles_db_sync_queue_rows',
  help: 'Rows in the eagle sync queue after the last queue drain, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const syncQueueFailedRowsMetric = new Gauge({
  name: 'eagles_db_sync_queue_failed_rows',
  help: 'Rows in the eagle sync queue whose sync failed at least once, after the last queue drain, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const syncQueueOldestWaitingSecondsMetric = new Gauge({
  name: 'eagles_db_sync_queue_oldest_waiting_seconds',
  help: 'Age in seconds of the oldest queue row that has not failed, after the last queue drain, by reality; 0 when none waits.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});

export const maintenanceFailureCountMetric = new Counter({
  name: 'eagles_db_maintenance_failures_total',
  help: 'Number of failed runs of the queue drain or the change-log cleanup, by reality.',
  labelNames: ['reality'] as const,
  registers: [metricsRegistry],
});
