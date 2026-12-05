import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from './app/app.module';
import { loadServiceConfig } from './config/service-config';
import { ConfigurationError } from './config/service-config.errors';

const logger = new Logger('ServiceStartup');

const bootstrap = async (): Promise<void> => {
  const config = loadServiceConfig();

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(config),
    new FastifyAdapter({
      bodyLimit: config.transport.maxRequestSizeBytes,
    }),
    { abortOnError: false },
  );

  try {
    app.enableShutdownHooks();

    await app.listen(config.port, config.host);

    logger.log(`Eagles server listening on ${config.host}:${config.port}`);
  } catch (error) {
    try {
      await app.close();
    } catch (cleanupError) {
      logger.error(
        'Startup cleanup failed',
        cleanupError instanceof Error ? (cleanupError.stack ?? cleanupError.message) : String(cleanupError),
      );
    }

    throw error;
  }
};

void bootstrap().catch((error) => {
  process.exitCode = 1;

  if (error instanceof ConfigurationError) {
    logger.error({
      operation: 'startup',
      problems: error.problems,
    });
  } else {
    logger.error('Startup failed', error instanceof Error ? (error.stack ?? error.message) : String(error));
  }
});
