import type { RunBatch } from '../maintenance/maintenance.types';
import type { VerifyResult } from '../verify/verify.types';
import { QUEUE_ROW_STATE } from './metrics.constants';
import {
  checkPassedMetric,
  jobBatchDurationMetric,
  jobFailureCountMetric,
  jobHandledRowsMetric,
  leaderMetric,
  queueOldestAgeMetric,
  queueRowsMetric,
} from './metrics';

export const reportLeader = (reality: string, isLeader: boolean): void => {
  leaderMetric.set({ reality }, isLeader ? 1 : 0);
};

export const measureJobBatch = async (reality: string, job: string, runBatch: RunBatch): Promise<number> => {
  const stopTimer = jobBatchDurationMetric.startTimer({ reality, job });

  try {
    const handledRows = await runBatch();

    jobHandledRowsMetric.inc({ reality, job }, handledRows);

    return handledRows;
  } catch (error) {
    jobFailureCountMetric.inc({ reality, job });

    throw error;
  } finally {
    stopTimer();
  }
};

export const reportVerifyResult = (reality: string, { checks, queue }: VerifyResult): void => {
  for (const check of checks) checkPassedMetric.set({ reality, check: check.name }, check.passed ? 1 : 0);

  if (queue === undefined) return;

  queueRowsMetric.set({ reality, state: QUEUE_ROW_STATE.queued }, queue.queuedRows);
  queueRowsMetric.set({ reality, state: QUEUE_ROW_STATE.failing }, queue.failingRows);
  queueOldestAgeMetric.set({ reality }, queue.oldestAgeSeconds);
};
