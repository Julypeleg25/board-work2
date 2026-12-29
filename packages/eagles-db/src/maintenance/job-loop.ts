import { delayUntilAborted } from '../common/delay.utils';
import { getErrorInfo } from '../common/error-info.utils';
import type { Log } from '../common/log.types';
import type { MaintenanceJob, RunJobOnce } from './maintenance.types';

export const repeatMaintenanceJobUntilAborted = async (
  job: MaintenanceJob,
  runJobOnce: RunJobOnce,
  log: Log,
  abortSignal: AbortSignal,
): Promise<void> => {
  // A run that handled as many rows as its limit left rows behind, so the next run starts at once.
  const runUntilNoRowsAreLeft = async (): Promise<void> => {
    let handledRows: number;

    do {
      handledRows = await runJobOnce();
    } while (handledRows >= job.rowLimit && !abortSignal.aborted);
  };

  while (!abortSignal.aborted) {
    try {
      await runUntilNoRowsAreLeft();
    } catch (error) {
      log('error', 'A maintenance job failed', { job: job.name, error: getErrorInfo(error) });
    }

    await delayUntilAborted(job.intervalMs, abortSignal);
  }
};
