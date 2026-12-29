import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from './app/app.module';
import { getErrorInfo } from './common/logging/error-info.utils';
import { EAGLES_DB_CONFIG } from './config/config.tokens';
import { LISTEN_HOST } from './config/eagles-db-config.constants';
import type { EaglesDbConfig } from './config/eagles-db-config.types';

const logger = new Logger('ServiceStartup');

const bootstrap = async (): Promise<void> => {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    abortOnError: false,
  });

  try {
    const { port } = app.get<EaglesDbConfig>(EAGLES_DB_CONFIG);

    app.enableShutdownHooks();

    await app.listen(port, LISTEN_HOST);

    logger.log({ message: 'Service is listening', host: LISTEN_HOST, port });
  } catch (error) {
    await app.close().catch(() => undefined);

    throw error;
  }
};

void bootstrap().catch((error) => {
  process.exitCode = 1;

  logger.error({ message: 'Service startup failed', error: getErrorInfo(error) });
});
