import type { Knex } from 'knex';
import type { QueryResult } from 'pg';
import { delayUntilAborted } from '../common/delay.utils';
import { getErrorInfo } from '../common/error-info.utils';
import type { Log } from '../common/log.types';
import {
  BOARD_CATALOG_SQL,
  VERIFY_CHECK_NAME,
  EXPECTED_TRIGGER_COUNT,
  SYNC_QUEUE_STATE_SQL,
  VERIFY_INTERVAL_MS,
} from './verify.constants';
import type {
  BoardCatalogRow,
  VerifyCheck,
  SyncQueueStateRow,
  SyncQueueState,
  ReportVerifyResult,
  VerifyResult,
} from './verify.types';

const fetchSyncQueueState = async (database: Knex): Promise<SyncQueueState> => {
  const syncQueue = (await database.raw<QueryResult<SyncQueueStateRow>>(SYNC_QUEUE_STATE_SQL)).rows[0];

  return {
    queuedRows: syncQueue.queued_rows,
    failingRows: syncQueue.failing_rows,
    oldestAgeSeconds: syncQueue.oldest_age_seconds,
  };
};

const fetchVerifyResult = async (database: Knex): Promise<VerifyResult> => {
  const boardCatalog = (await database.raw<QueryResult<BoardCatalogRow>>(BOARD_CATALOG_SQL)).rows[0];
  const checks: VerifyCheck[] = [
    { name: VERIFY_CHECK_NAME.verifyRan, passed: true },
    { name: VERIFY_CHECK_NAME.objectsInstalled, passed: boardCatalog.objects_installed },
    {
      name: VERIFY_CHECK_NAME.triggersInstalled,
      passed:
        boardCatalog.trigger_count === EXPECTED_TRIGGER_COUNT && boardCatalog.not_always_enabled_count === 0,
      detail: `${boardCatalog.trigger_count} of ${EXPECTED_TRIGGER_COUNT} installed, ${boardCatalog.not_always_enabled_count} not always enabled`,
    },
    {
      name: VERIFY_CHECK_NAME.indexesValid,
      passed: boardCatalog.invalid_indexes === null,
      detail: boardCatalog.invalid_indexes ?? undefined,
    },
  ];

  // The queue table can be read only when the board objects exist.
  return boardCatalog.objects_installed
    ? { checks, syncQueue: await fetchSyncQueueState(database) }
    : { checks };
};

// Never throws: a verify that could not run is itself a failed check, so health and metrics show it.
export const verifyDatabase = async (database: Knex): Promise<VerifyResult> => {
  try {
    return await fetchVerifyResult(database);
  } catch (error) {
    return {
      checks: [{ name: VERIFY_CHECK_NAME.verifyRan, passed: false, detail: getErrorInfo(error).message }],
    };
  }
};

export const getFailedChecks = ({ checks }: VerifyResult): VerifyCheck[] =>
  checks.filter((check) => !check.passed);

export const verifyUntilAborted = async (
  database: Knex,
  reportVerifyResult: ReportVerifyResult,
  log: Log,
  abortSignal: AbortSignal,
  intervalMs = VERIFY_INTERVAL_MS,
): Promise<void> => {
  while (!abortSignal.aborted) {
    await delayUntilAborted(intervalMs, abortSignal);

    if (abortSignal.aborted) return;

    const verifyResult = await verifyDatabase(database);
    const failedChecks = getFailedChecks(verifyResult);

    reportVerifyResult(verifyResult);

    if (failedChecks.length > 0) log('error', 'The verify found failed checks', { failedChecks });
  }
};
