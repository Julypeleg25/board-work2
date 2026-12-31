import type { Knex } from 'knex';
import type { Client } from 'pg';
import type { DatabaseQueryCallback } from './database-connection.types';

export const withReadOnlyTransaction = async <Result>(
  database: Knex,
  cancellationSignal: AbortSignal,
  queryCallback: DatabaseQueryCallback<Result>,
): Promise<Result> => {
  const connection: Client = await database.client.acquireConnection();

  let disconnectPromise: Promise<void> | undefined;
  const disconnectOnAbort = () => (disconnectPromise = connection.end());
  cancellationSignal.addEventListener('abort', disconnectOnAbort, { once: true });

  try {
    cancellationSignal.throwIfAborted();

    return await database.transaction(queryCallback, {
      isolationLevel: 'repeatable read',
      readOnly: true,
      connection,
    });
  } finally {
    cancellationSignal.removeEventListener('abort', disconnectOnAbort);
    await disconnectPromise;
    await database.client.releaseConnection(connection);
  }
};
