import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from './app/app.module';
import { getErrorInfo } from './common/logging/error-info.utils';
import { loadServiceConfig } from './config/service-config';
import { LISTEN_HOST, MAX_REQUEST_SIZE_BYTES } from './config/service-config.constants';
import { ConfigurationError } from './config/service-config.errors';

const logger = new Logger('ServiceStartup');

const bootstrap = async (): Promise<void> => {
  const config = loadServiceConfig();

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(config),
    new FastifyAdapter({ bodyLimit: MAX_REQUEST_SIZE_BYTES }),
    { abortOnError: false },
  );

  try {
    app.enableShutdownHooks();

    await app.listen(config.port, LISTEN_HOST);

    logger.log({ message: 'Service is listening', host: LISTEN_HOST, port: config.port });
  } catch (error) {
    await app.close().catch(() => undefined);

    throw error;
  }
};

void bootstrap().catch((error) => {
  process.exitCode = 1;

  if (error instanceof ConfigurationError) {
    logger.error({ message: 'Service configuration is invalid', problems: error.problems });
  } else {
    logger.error({ message: 'Service startup failed', error: getErrorInfo(error) });
  }
});
