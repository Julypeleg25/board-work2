import { getErrorInfo } from './common/error-info.utils';
import { writeLog } from './common/log.utils';
import { loadEaglesDbConfig } from './config/eagles-db-config';
import { createRealitiesHealth } from './health/health';
import { startHealthAndMetricsServer } from './http/http-server';
import { maintainRealities } from './maintain-realities';
import { metricsRegistry } from './metrics/metrics.registry';
import { migrateRealities } from './migrate/migrate-realities';

const MIGRATE_COMMAND = 'migrate';
const RUN_COMMAND = 'run';
const SHUTDOWN_SIGNAL_NAMES = ['SIGTERM', 'SIGINT'] as const;

const bootstrap = async (): Promise<void> => {
  const command = process.argv[2];

  if (command !== MIGRATE_COMMAND && command !== RUN_COMMAND) {
    throw new Error(`Expected the command: ${MIGRATE_COMMAND} or ${RUN_COMMAND}`);
  }

  const config = loadEaglesDbConfig();

  if (command === MIGRATE_COMMAND) {
    await migrateRealities(config, writeLog);

    return;
  }

  const shutdownController = new AbortController();
  const health = createRealitiesHealth(config.realities.map(({ reality }) => reality));
  const httpServer = await startHealthAndMetricsServer({
    port: config.port,
    getHealthReport: health.getHealthReport,
    metricsRegistry,
  });

  writeLog('info', 'Service is listening', { port: httpServer.port });

  try {
    await migrateRealities(config, writeLog);

    for (const signalName of SHUTDOWN_SIGNAL_NAMES) {
      process.once(signalName, () => {
        writeLog('info', 'Service shutdown started', { signal: signalName });
        shutdownController.abort();
      });
    }

    // Returns when the service is shut down.
    await maintainRealities(config, health, writeLog, shutdownController.signal);
  } finally {
    // After a failure this also ends the work of the realities that did not fail.
    shutdownController.abort();
    await httpServer.close();
  }
};

void bootstrap().catch((error) => {
  process.exitCode = 1;

  writeLog('error', 'Service failed', { error: getErrorInfo(error) });
});
