import type { Knex } from 'knex';
import type { Log } from '../common/log.types';
import type { Stop } from '../common/stop.types';
import { measureJobBatch } from '../metrics/metrics.utils';
import { startJobLoop } from './job-loop';
import { CLEANUP_BATCH_ROWS, CLEANUP_INTERVAL_MS, DRAIN_BATCH_ROWS } from './maintenance.constants';
import type { HandledRows, MaintenanceJob } from './maintenance.types';

export const getMaintenanceJobs = (drainIntervalMs: number): MaintenanceJob[] => [
  {
    name: 'queue drain',
    statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows',
    batchRows: DRAIN_BATCH_ROWS,
    intervalMs: drainIntervalMs,
  },
  {
    name: 'change-log cleanup',
    statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows',
    batchRows: CLEANUP_BATCH_ROWS,
    intervalMs: CLEANUP_INTERVAL_MS,
  },
];

export const runJobBatch = async (database: Knex, job: MaintenanceJob): Promise<number> => {
  const result = await database.raw<{ rows: HandledRows[] }>(job.statement, [job.batchRows]);

  return Number(result.rows[0].handled_rows);
};

export const startMaintenance = (
  database: Knex,
  jobs: readonly MaintenanceJob[],
  log: Log,
  reality: string,
): Stop => {
  const stops = jobs.map((job) =>
    startJobLoop(job, () => measureJobBatch(reality, job.name, () => runJobBatch(database, job)), log),
  );

  return async () => {
    await Promise.all(stops.map((stop) => stop()));
  };
};
