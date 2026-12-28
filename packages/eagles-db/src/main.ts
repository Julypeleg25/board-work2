import { getErrorInfo } from './common/error-info.utils';
import { writeLog } from './common/log.utils';
import type { Stop } from './common/stop.types';
import { loadEaglesDbConfig } from './config/eagles-db-config';
import type { EaglesDbConfig } from './config/eagles-db-config.types';
import { createHealth } from './health/health';
import { startHttpServer } from './http/http-server';
import { metricsRegistry } from './metrics/metrics.registry';
import { maintainRealities, migrateRealities } from './run';

const MIGRATE_COMMAND = 'migrate';
const RUN_COMMAND = 'run';
const STOP_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

const startService = async (config: EaglesDbConfig): Promise<Stop> => {
  const health = createHealth(config.realities.map(({ reality }) => reality));
  const httpServer = await startHttpServer({ port: config.port, readHealth: health.read, metricsRegistry });

  writeLog('info', 'Health and metrics are served', { port: httpServer.port });

  try {
    await migrateRealities(config, writeLog);

    const stopMaintenance = await maintainRealities(config, health, writeLog);

    return async () => {
      await stopMaintenance();
      await httpServer.stop();
    };
  } catch (error) {
    await httpServer.stop();

    throw error;
  }
};

const run = async (): Promise<void> => {
  const command = process.argv[2];

  if (command !== MIGRATE_COMMAND && command !== RUN_COMMAND) {
    throw new Error(`Expected the command: ${MIGRATE_COMMAND} or ${RUN_COMMAND}`);
  }

  const config = loadEaglesDbConfig();

  if (command === MIGRATE_COMMAND) {
    await migrateRealities(config, writeLog);

    return;
  }

  const stop = await startService(config);

  for (const stopSignal of STOP_SIGNALS) {
    process.once(stopSignal, () => {
      writeLog('info', 'Stopping', { signal: stopSignal });
      void stop().catch((error) => {
        process.exitCode = 1;
        writeLog('error', 'The stop failed', { error: getErrorInfo(error) });
      });
    });
  }

  writeLog('info', 'Maintenance is running', { realities: config.realities.map(({ reality }) => reality) });
};

void run().catch((error) => {
  process.exitCode = 1;

  writeLog('error', 'The start failed', { error: getErrorInfo(error) });
});
