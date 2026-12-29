import type { Log } from './common/log.types';
import { withLogFields } from './common/log.utils';
import type { EaglesDbConfig, RealityConfig } from './config/eagles-db-config.types';
import { createPrimaryDatabase } from './database/primary-database';
import type { RealitiesHealth } from './health/health.types';
import { runMaintenanceJobs } from './maintenance/maintenance';
import { reportVerifyResult } from './metrics/metrics.utils';
import { getFailedChecks, verifyDatabase, verifyUntilAborted } from './verify/verify';
import type { VerifyResult } from './verify/verify.types';

const maintainReality = async (
  { reality, primaryUrl }: RealityConfig,
  changeLogRetentionHours: number,
  health: RealitiesHealth,
  log: Log,
  shutdownSignal: AbortSignal,
): Promise<void> => {
  const realityLog = withLogFields(log, { reality });
  const database = createPrimaryDatabase(primaryUrl);

  const reportToHealthAndMetrics = (verifyResult: VerifyResult): void => {
    health.setRealityChecks(reality, verifyResult.checks);
    reportVerifyResult(reality, verifyResult);
  };

  try {
    const startupVerifyResult = await verifyDatabase(database);
    const failedChecks = getFailedChecks(startupVerifyResult);

    reportToHealthAndMetrics(startupVerifyResult);

    if (failedChecks.length > 0) {
      throw new Error(`The verify of reality ${reality} failed: ${JSON.stringify(failedChecks)}`);
    }

    realityLog('info', 'The database is verified');

    await Promise.all([
      verifyUntilAborted(database, reportToHealthAndMetrics, realityLog, shutdownSignal),
      runMaintenanceJobs(database, realityLog, reality, changeLogRetentionHours, shutdownSignal),
    ]);
  } finally {
    await database.destroy();
  }
};

export const maintainRealities = async (
  { realities, changeLogRetentionHours }: EaglesDbConfig,
  health: RealitiesHealth,
  log: Log,
  shutdownSignal: AbortSignal,
): Promise<void> => {
  await Promise.all(
    realities.map((realityConfig) =>
      maintainReality(realityConfig, changeLogRetentionHours, health, log, shutdownSignal),
    ),
  );
};
