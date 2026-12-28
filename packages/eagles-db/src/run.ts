import type { Log } from './common/log.types';
import { withLogFields } from './common/log.utils';
import type { Stop } from './common/stop.types';
import type { EaglesDbConfig, RealityConfig } from './config/eagles-db-config.types';
import { createPrimaryDatabase } from './database/primary-database';
import type { Health } from './health/health.types';
import { runAsLeader } from './leader/leader';
import { getMaintenanceJobs, startMaintenance } from './maintenance/maintenance';
import { reportLeader, reportVerifyResult } from './metrics/metrics.utils';
import { migrateReality } from './migrate/migrate-reality';
import { getFailedChecks, startVerify, verifyDatabase } from './verify/verify';
import type { VerifyResult } from './verify/verify.types';

export const migrateRealities = async ({ realities }: EaglesDbConfig, log: Log): Promise<void> => {
  for (const reality of realities) {
    const result = await migrateReality(reality);

    log('info', 'The database is migrated', { reality: reality.reality, ...result });
  }
};

const maintainReality = async (
  { reality, primaryUrl }: RealityConfig,
  drainIntervalMs: number,
  health: Health,
  log: Log,
): Promise<Stop> => {
  const realityLog = withLogFields(log, { reality });
  const database = createPrimaryDatabase(primaryUrl);
  const jobs = getMaintenanceJobs(drainIntervalMs);
  const report = (result: VerifyResult): void => {
    health.report(reality, result);
    reportVerifyResult(reality, result);
  };
  const firstResult = await verifyDatabase(database);
  const failedChecks = getFailedChecks(firstResult);

  report(firstResult);
  reportLeader(reality, false);

  if (failedChecks.length > 0) {
    await database.destroy();

    throw new Error(`The verify of reality ${reality} failed: ${JSON.stringify(failedChecks)}`);
  }

  realityLog('info', 'The database is verified');

  const stopVerify = startVerify(database, report, realityLog);
  const stopLeader = runAsLeader({
    primaryUrl,
    startWork: () => {
      const stopMaintenance = startMaintenance(database, jobs, realityLog, reality);

      reportLeader(reality, true);

      return async () => {
        await stopMaintenance();
        reportLeader(reality, false);
      };
    },
    log: realityLog,
  });

  return async () => {
    await Promise.all([stopLeader(), stopVerify()]);
    await database.destroy();
  };
};

export const maintainRealities = async (
  { realities, drainIntervalMs }: EaglesDbConfig,
  health: Health,
  log: Log,
): Promise<Stop> => {
  const stops: Stop[] = [];
  const stop = async (): Promise<void> => {
    await Promise.all(stops.map((stopReality) => stopReality()));
  };

  try {
    for (const reality of realities) stops.push(await maintainReality(reality, drainIntervalMs, health, log));
  } catch (error) {
    await stop();

    throw error;
  }

  return stop;
};
