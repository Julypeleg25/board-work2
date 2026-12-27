import type { Knex } from 'knex';
import { describe, expect, it, vi } from 'vitest';
import { DatabaseQueryFetcher } from '../../../src/database/database-query-fetcher/database-query-fetcher';

const createFetcher = () => {
  const shutdownController = new AbortController();
  const connection = { end: vi.fn().mockResolvedValue(undefined) };
  const readDatabasePool = {
    client: {
      acquireConnection: vi.fn().mockResolvedValue(connection),
      releaseConnection: vi.fn().mockResolvedValue(undefined),
    },
    transaction: vi.fn((callback: (transaction: Knex.Transaction) => unknown) =>
      callback({} as Knex.Transaction),
    ),
  };
  const databaseQueryFetcher = new DatabaseQueryFetcher(
    readDatabasePool as unknown as Knex,
    shutdownController.signal,
  );

  return { databaseQueryFetcher, readDatabasePool, connection, shutdownController };
};

describe('DatabaseQueryFetcher', () => {
  it('runs the query in a read-only repeatable-read transaction and releases the connection', async () => {
    const { databaseQueryFetcher, readDatabasePool, connection } = createFetcher();
    const queryCallback = vi.fn().mockResolvedValue('rows');

    const queryResult = await databaseQueryFetcher.fetchQueryResult('count', queryCallback);

    expect(queryResult).toBe('rows');
    expect(readDatabasePool.transaction).toHaveBeenCalledWith(queryCallback, {
      isolationLevel: 'repeatable read',
      readOnly: true,
      connection,
    });
    expect(readDatabasePool.client.releaseConnection).toHaveBeenCalledTimes(1);
  });

  it('ends the connection on a caller cancellation and passes on the error the cancelled query raised', async () => {
    const { databaseQueryFetcher, connection } = createFetcher();
    const cancellation = new AbortController();
    const queryError = new Error('Connection terminated');

    const fetch = databaseQueryFetcher.fetchQueryResult(
      'count',
      async () => {
        cancellation.abort();
        throw queryError;
      },
      cancellation.signal,
    );

    await expect(fetch).rejects.toBe(queryError);
    expect(connection.end).toHaveBeenCalledTimes(1);
  });

  it('ends the connection when the service shuts down during a read and passes on the error of the read', async () => {
    const { databaseQueryFetcher, connection, shutdownController } = createFetcher();

    const fetch = databaseQueryFetcher.fetchQueryResult('count', async () => {
      shutdownController.abort();
      throw new Error('Connection terminated');
    });

    await expect(fetch).rejects.toThrow('Connection terminated');
    expect(connection.end).toHaveBeenCalledTimes(1);
  });

  it('passes a query failure through unchanged', async () => {
    const { databaseQueryFetcher, readDatabasePool } = createFetcher();
    const queryError = new Error('syntax error');

    await expect(
      databaseQueryFetcher.fetchQueryResult('count', () => Promise.reject(queryError)),
    ).rejects.toBe(queryError);
    expect(readDatabasePool.client.releaseConnection).toHaveBeenCalledTimes(1);
  });
});
