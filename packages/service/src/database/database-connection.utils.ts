import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import { createDatabaseReadCancellationError } from './database-read.errors';

const logger = new Logger('DatabaseConnection');

export const withDatabaseConnection = async <Result>(
  database: Knex,
  cancellationSignal: AbortSignal,
  callback: (connection: Client) => Promise<Result>,
): Promise<Result> => {
  if (cancellationSignal.aborted) throw createDatabaseReadCancellationError(cancellationSignal.reason);

  const connection: Client = await database.client.acquireConnection();

  let disconnectPromise: Promise<void> | undefined;
  const disconnectOnAbort = () => (disconnectPromise ??= connection.end());
  cancellationSignal.addEventListener('abort', disconnectOnAbort, { once: true });

  if (cancellationSignal.aborted) {
    disconnectOnAbort();
  }

  try {
    cancellationSignal.throwIfAborted();

    return await callback(connection);
  } catch (error) {
    if (disconnectPromise) throw createDatabaseReadCancellationError(error);

    throw error;
  } finally {
    try {
      cancellationSignal.removeEventListener('abort', disconnectOnAbort);
      await disconnectPromise;
    } finally {
      try {
        await database.client.releaseConnection(connection);
      } catch (error) {
        logger.error({ message: 'Database connection release failed', error });
        throw error;
      }
    }
  }
};
