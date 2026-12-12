import type { Knex } from 'knex';
import type { Client } from 'pg';

export const withDatabaseConnection = async <Result>(
  database: Knex,
  cancellationSignal: AbortSignal,
  callback: (connection: Client) => Promise<Result>,
): Promise<Result> => {
  const connection: Client = await database.client.acquireConnection();

  let disconnectPromise: Promise<void> | undefined;
  const disconnectOnAbort = () => (disconnectPromise = connection.end());
  cancellationSignal.addEventListener('abort', disconnectOnAbort, { once: true });

  try {
    cancellationSignal.throwIfAborted();

    return await callback(connection);
  } finally {
    cancellationSignal.removeEventListener('abort', disconnectOnAbort);
    await disconnectPromise;
    await database.client.releaseConnection(connection);
  }
};
