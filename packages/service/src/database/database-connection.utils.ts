import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import { createDatabaseReadCancellationError } from './database-read.errors';

const logger = new Logger('DatabaseConnection');

/**
 * Borrows one physical connection for the callback, so all of its statements share one PostgreSQL session.
 * Aborting ends the acquired connection; cancellation is checked after pool acquisition, before issuing SQL.
 * Cleanup waits for any initiated disconnection, then attempts release through the pool lifecycle.
 *
 * Fails with a READ_CANCELLED `DatabaseReadError` when the abort interrupted the work. A release failure is not an
 * interruption: it is thrown as it is, also after an abort.
 */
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
    // This function ended the connection, so whatever the callback threw is the interruption.
    if (disconnectPromise) throw createDatabaseReadCancellationError(error);

    throw error;
  } finally {
    try {
      // A later abort of this signal must not disconnect the connection after another request borrows it.
      cancellationSignal.removeEventListener('abort', disconnectOnAbort);
      await disconnectPromise;
    } finally {
      try {
        await database.client.releaseConnection(connection);
      } catch (error) {
        // Cancelled fetch consumers may suppress their logs; cleanup failures still need diagnostics here.
        logger.error({ message: 'Database connection release failed', error });
        throw error;
      }
    }
  }
};
