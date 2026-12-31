import { afterAll, describe, expect, it, vi } from 'vitest';
import { DatabaseQueryFetcher } from '../../src/database/database-query-fetcher';
import { createTestKnex } from '../fixtures/herd-fixture';

const LONG_QUERY_SQL = 'SELECT pg_sleep(30) AS cancelled_query_test';
const COUNT_RUNNING_LONG_QUERIES_SQL = `
  SELECT count(*)::int AS total FROM pg_stat_activity
   WHERE state = 'active' AND query = ? AND pid <> pg_backend_pid()`;
const SERVER_STOP_TIMEOUT_MS = 5000;
const TEST_TIMEOUT_BELOW_STATEMENT_TIMEOUT_MS = 8000;

const readDatabasePool = createTestKnex();
const observerDatabasePool = createTestKnex();

afterAll(() => Promise.all([readDatabasePool.destroy(), observerDatabasePool.destroy()]));

const countRunningLongQueries = async (): Promise<number> =>
  (await observerDatabasePool.raw(COUNT_RUNNING_LONG_QUERIES_SQL, [LONG_QUERY_SQL])).rows[0].total;

describe('DatabaseQueryFetcher against a running query', () => {
  it(
    'stops the query on the database server when the caller cancels, and reads again afterwards',
    async () => {
      const databaseQueryFetcher = new DatabaseQueryFetcher(readDatabasePool, new AbortController().signal);
      const cancellation = new AbortController();

      const longFetch = databaseQueryFetcher.fetchQueryResult(
        'long_query',
        (transaction) => transaction.raw(LONG_QUERY_SQL),
        cancellation.signal,
      );
      const longFetchOutcome = expect(longFetch).rejects.toThrow();

      await vi.waitFor(async () => expect(await countRunningLongQueries()).toBe(1));

      cancellation.abort();

      await longFetchOutcome;
      await vi.waitFor(async () => expect(await countRunningLongQueries()).toBe(0), {
        timeout: SERVER_STOP_TIMEOUT_MS,
      });

      const nextFetch = databaseQueryFetcher.fetchQueryResult('next_query', async (transaction) => {
        const { rows } = await transaction.raw('SELECT 1 AS value');

        return rows[0].value;
      });

      await expect(nextFetch).resolves.toBe(1);
    },
    TEST_TIMEOUT_BELOW_STATEMENT_TIMEOUT_MS,
  );
});
