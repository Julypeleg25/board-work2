import type { Reality } from '../config/eagles-db-config.types';
import type { RunJobOnce } from '../maintenance/maintenance.types';
import type { VerifyResult } from '../verify/verify.types';
import { QUEUE_ROW_STATE } from './metrics.constants';
import {
  checkPassedMetric,
  jobBatchDurationMetric,
  jobFailureCountMetric,
  jobHandledRowsMetric,
  queueOldestAgeMetric,
  queueRowsMetric,
} from './metrics';

export const measureJobRun = async (
  reality: Reality,
  job: string,
  runJobOnce: RunJobOnce,
): Promise<number> => {
  const stopTimer = jobBatchDurationMetric.startTimer({ reality, job });

  try {
    const handledRows = await runJobOnce();

    jobHandledRowsMetric.inc({ reality, job }, handledRows);

    return handledRows;
  } catch (error) {
    jobFailureCountMetric.inc({ reality, job });

    throw error;
  } finally {
    stopTimer();
  }
};

export const reportVerifyResult = (reality: Reality, { checks, syncQueue }: VerifyResult): void => {
  for (const check of checks) checkPassedMetric.set({ reality, check: check.name }, check.passed ? 1 : 0);

  if (syncQueue === undefined) return;

  queueRowsMetric.set({ reality, state: QUEUE_ROW_STATE.queued }, syncQueue.queuedRows);
  queueRowsMetric.set({ reality, state: QUEUE_ROW_STATE.failing }, syncQueue.failingRows);
  queueOldestAgeMetric.set({ reality }, syncQueue.oldestAgeSeconds);
};
