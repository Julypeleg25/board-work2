import type { Reality } from '../config/eagles-db-config.types';
import type { Knex } from 'knex';
import type { QueryResult } from 'pg';
import type { Log } from '../common/log.types';
import { measureJobRun } from '../metrics/metrics.utils';
import { repeatMaintenanceJobUntilAborted } from './job-loop';
import {
  CHANGE_LOG_CLEANUP_INTERVAL_MS,
  CHANGE_LOG_CLEANUP_JOB_NAME,
  CHANGE_LOG_CLEANUP_ROW_LIMIT,
  CHANGE_LOG_CLEANUP_STATEMENT,
  SYNC_QUEUE_DRAIN_JOB,
} from './maintenance.constants';
import type { HandledRowsRow, MaintenanceJob } from './maintenance.types';

export const getChangeLogCleanupJob = (changeLogRetentionHours: number): MaintenanceJob => ({
  name: CHANGE_LOG_CLEANUP_JOB_NAME,
  statement: CHANGE_LOG_CLEANUP_STATEMENT,
  rowLimit: CHANGE_LOG_CLEANUP_ROW_LIMIT,
  parametersAfterRowLimit: [changeLogRetentionHours],
  intervalMs: CHANGE_LOG_CLEANUP_INTERVAL_MS,
});

export const runMaintenanceJobOnce = async (database: Knex, job: MaintenanceJob): Promise<number> => {
  const result = await database.raw<QueryResult<HandledRowsRow>>(job.statement, [
    job.rowLimit,
    ...job.parametersAfterRowLimit,
  ]);

  return Number(result.rows[0].handled_rows);
};

export const runMaintenanceJobs = async (
  database: Knex,
  log: Log,
  reality: Reality,
  changeLogRetentionHours: number,
  abortSignal: AbortSignal,
): Promise<void> => {
  const jobs = [SYNC_QUEUE_DRAIN_JOB, getChangeLogCleanupJob(changeLogRetentionHours)];

  await Promise.all(
    jobs.map((job) =>
      repeatMaintenanceJobUntilAborted(
        job,
        () => measureJobRun(reality, job.name, () => runMaintenanceJobOnce(database, job)),
        log,
        abortSignal,
      ),
    ),
  );
};
