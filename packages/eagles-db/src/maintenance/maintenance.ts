import type { Reality } from '../config/eagles-db-config.types';
import type { Knex } from 'knex';
import type { QueryResult } from 'pg';
import type { Log } from '../common/log.types';
import { measureJobRun } from '../metrics/metrics.utils';
import { repeatMaintenanceJobUntilAborted } from './job-loop';
import { MAINTENANCE_JOBS } from './maintenance.constants';
import type { HandledRowsRow, MaintenanceJob } from './maintenance.types';

export const runMaintenanceJobOnce = async (database: Knex, job: MaintenanceJob): Promise<number> => {
  const result = await database.raw<QueryResult<HandledRowsRow>>(job.statement, [job.rowLimit]);

  return Number(result.rows[0].handled_rows);
};

export const runMaintenanceJobs = async (
  database: Knex,
  log: Log,
  reality: Reality,
  abortSignal: AbortSignal,
): Promise<void> => {
  await Promise.all(
    MAINTENANCE_JOBS.map((job) =>
      repeatMaintenanceJobUntilAborted(
        job,
        () => measureJobRun(reality, job.name, () => runMaintenanceJobOnce(database, job)),
        log,
        abortSignal,
      ),
    ),
  );
};
