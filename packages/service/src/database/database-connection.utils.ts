import type { Knex } from 'knex';
import type { Client } from 'pg';
import type { DatabaseConnectionCallback, DatabaseQueryCallback } from './database-connection.types';

export const withDatabaseConnection = async <Result>(
  database: Knex,
  cancellationSignal: AbortSignal,
  callback: DatabaseConnectionCallback<Result>,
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

export const withReadOnlyTransaction = <Result>(
  database: Knex,
  cancellationSignal: AbortSignal,
  queryCallback: DatabaseQueryCallback<Result>,
): Promise<Result> =>
  withDatabaseConnection(database, cancellationSignal, (connection) =>
    database.transaction(queryCallback, { isolationLevel: 'repeatable read', readOnly: true, connection }),
  );
