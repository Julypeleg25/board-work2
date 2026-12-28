import { getErrorInfo } from '../common/error-info.utils';
import type { Log } from '../common/log.types';
import { pause } from '../common/pause.utils';
import type { Stop } from '../common/stop.types';
import type { MaintenanceJob, RunBatch } from './maintenance.types';

export const startJobLoop = (job: MaintenanceJob, runBatch: RunBatch, log: Log): Stop => {
  const stopController = new AbortController();
  const { signal } = stopController;

  const runUntilStopped = async (): Promise<void> => {
    while (!signal.aborted) {
      try {
        let handledRows = job.batchRows;

        while (handledRows >= job.batchRows && !signal.aborted) handledRows = await runBatch();
      } catch (error) {
        log('error', 'A maintenance job failed', { job: job.name, error: getErrorInfo(error) });
      }

      await pause(job.intervalMs, signal);
    }
  };

  const stopped = runUntilStopped();

  return async () => {
    stopController.abort();
    await stopped;
  };
};
