import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from './app/app.module';
import { getErrorInfo } from './common/logging/error-info.utils';
import { SERVICE_CONFIG } from './config/config.tokens';
import { LISTEN_HOST, MAX_REQUEST_SIZE_BYTES } from './config/service-config.constants';
import type { ServiceConfig } from './config/service-config.types';

const logger = new Logger('ServiceStartup');

const bootstrap = async (): Promise<void> => {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ bodyLimit: MAX_REQUEST_SIZE_BYTES }),
    { abortOnError: false },
  );

  try {
    const { port } = app.get<ServiceConfig>(SERVICE_CONFIG);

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
