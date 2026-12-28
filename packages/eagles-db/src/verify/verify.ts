import type { Knex } from 'knex';
import { getErrorInfo } from '../common/error-info.utils';
import type { Log } from '../common/log.types';
import { pause } from '../common/pause.utils';
import type { Stop } from '../common/stop.types';
import {
  CATALOG_SQL,
  CHECK_NAME,
  EXPECTED_TRIGGER_COUNT,
  QUEUE_SQL,
  VERIFY_INTERVAL_MS,
} from './verify.constants';
import type { CatalogRow, Check, QueueRow, ReportVerifyResult, VerifyResult } from './verify.types';

const fetchQueueState = async (database: Knex): Promise<VerifyResult['queue']> => {
  const queue = (await database.raw<{ rows: QueueRow[] }>(QUEUE_SQL)).rows[0];

  return {
    queuedRows: queue.queued_rows,
    failingRows: queue.failing_rows,
    oldestAgeSeconds: queue.oldest_age_seconds,
  };
};

const checkDatabase = async (database: Knex): Promise<VerifyResult> => {
  const catalog = (await database.raw<{ rows: CatalogRow[] }>(CATALOG_SQL)).rows[0];
  const checks: Check[] = [
    { name: CHECK_NAME.objectsInstalled, passed: catalog.objects_installed, detail: '' },
    {
      name: CHECK_NAME.triggersInstalled,
      passed: catalog.trigger_count === EXPECTED_TRIGGER_COUNT && catalog.not_always_count === 0,
      detail: `${catalog.trigger_count} of ${EXPECTED_TRIGGER_COUNT} installed, ${catalog.not_always_count} not always enabled`,
    },
    {
      name: CHECK_NAME.indexesValid,
      passed: catalog.invalid_indexes === null,
      detail: catalog.invalid_indexes ?? '',
    },
  ];

  return catalog.objects_installed ? { checks, queue: await fetchQueueState(database) } : { checks };
};

export const verifyDatabase = async (database: Knex): Promise<VerifyResult> => {
  try {
    return await checkDatabase(database);
  } catch (error) {
    return { checks: [{ name: CHECK_NAME.verifyRan, passed: false, detail: getErrorInfo(error).message }] };
  }
};

export const getFailedChecks = ({ checks }: VerifyResult): Check[] => checks.filter((check) => !check.passed);

export const startVerify = (
  database: Knex,
  report: ReportVerifyResult,
  log: Log,
  intervalMs = VERIFY_INTERVAL_MS,
): Stop => {
  const stopController = new AbortController();
  const { signal } = stopController;

  const runUntilStopped = async (): Promise<void> => {
    while (!signal.aborted) {
      await pause(intervalMs, signal);

      if (signal.aborted) return;

      const result = await verifyDatabase(database);
      const failedChecks = getFailedChecks(result);

      report(result);

      if (failedChecks.length > 0) log('error', 'The verify found failed checks', { failedChecks });
    }
  };

  const stopped = runUntilStopped();

  return async () => {
    stopController.abort();
    await stopped;
  };
};
