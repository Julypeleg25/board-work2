import { describe, expect, it } from 'vitest';
import { DatabaseQueryFetcher } from '../../src/database/database-query-fetcher';
import { createMockDatabasePool } from '../helpers/mock-database';

const createFetcher = () => {
  const shutdownController = new AbortController();
  const { databasePool, connection } = createMockDatabasePool();
  const databaseQueryFetcher = new DatabaseQueryFetcher(databasePool, shutdownController.signal);

  return { databaseQueryFetcher, connection, shutdownController };
};

describe('DatabaseQueryFetcher', () => {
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
});
