import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseChangeMonitor } from '../../src/database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../../src/database/database-query-fetcher/database-query-fetcher';
import {
  READ_DATABASE_CHECK_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_DELAY_MS,
  WAL_POSITION_RETRY_TIMEOUT_MS,
} from '../../src/database/database-query-fetcher/database-query-fetcher.constants';
import { DATABASE_READ_ERROR_REASON } from '../../src/database/database-read.errors';
import { createMockClock, type MockDelay } from '../helpers/mock-delay';

const mockDelay = vi.hoisted(() => ({ delay: undefined as unknown as MockDelay }));

vi.mock('node:timers/promises', () => ({
  setTimeout: (...delayArguments: Parameters<MockDelay>) => mockDelay.delay(...delayArguments),
}));

const getLsnOffset = (lsn: string): number => parseInt(lsn.split('/')[1], 16);

const createFetcher = (replayedLsns: string[], latestChangeLsn = '0/64') => {
  const shutdownController = new AbortController();
  const state = {
    replayedLsns,
    connectionError: undefined as Error | undefined,
  };
  const connection = {
    query: vi.fn(async (_statement: string, [requiredLsn]: string[] = []) => {
      if (state.connectionError) throw state.connectionError;
      const replayedLsn = state.replayedLsns.length > 1 ? state.replayedLsns.shift()! : state.replayedLsns[0];

      return {
        rows: [
          {
            lsn: replayedLsn,
            replayedLsn,
            isRequiredLsnReplayed:
              requiredLsn !== undefined && getLsnOffset(replayedLsn) >= getLsnOffset(requiredLsn),
          },
        ],
      };
    }),
    end: vi.fn().mockResolvedValue(undefined),
  };
  const readDatabasePool = {
    client: {
      acquireConnection: vi.fn().mockResolvedValue(connection),
      releaseConnection: vi.fn().mockResolvedValue(undefined),
    },
    transaction: vi.fn((callback: (transaction: Knex.Transaction) => unknown) =>
      callback({} as Knex.Transaction),
    ),
  };
  const databaseChangeMonitor = {
    getLatestChangeLsn: () => latestChangeLsn,
  };
  const databaseQueryFetcher = new DatabaseQueryFetcher(
    readDatabasePool as unknown as Knex,
    databaseChangeMonitor as unknown as DatabaseChangeMonitor,
    shutdownController.signal,
  );

  return { databaseQueryFetcher, readDatabasePool, connection, shutdownController, state };
};

describe('DatabaseQueryFetcher', () => {
  let clock: ReturnType<typeof createMockClock>['clock'];

  beforeEach(() => {
    Logger.overrideLogger(false);
    const mockClock = createMockClock();
    clock = mockClock.clock;
    mockDelay.delay = mockClock.delay;
  });

  afterEach(() => vi.restoreAllMocks());

  describe('fetchQueryResult', () => {
    it('runs the query at once when the read database already replayed the latest change', async () => {
      const { databaseQueryFetcher, readDatabasePool, connection } = createFetcher(['0/64']);
      const queryCallback = vi.fn().mockResolvedValue('rows');

      const queryResult = await databaseQueryFetcher.fetchQueryResult('count', queryCallback);

      expect(queryResult).toBe('rows');
      expect(clock.delaysMs).toEqual([]);
      expect(readDatabasePool.transaction).toHaveBeenCalledWith(queryCallback, {
        isolationLevel: 'repeatable read',
        readOnly: true,
        connection,
      });
      expect(readDatabasePool.client.releaseConnection).toHaveBeenCalledTimes(1);
    });

    it('asks the read database whether it replayed the latest change LSN of the change monitor', async () => {
      const { databaseQueryFetcher, connection } = createFetcher(['0/C8'], '0/C8');

      await databaseQueryFetcher.fetchQueryResult('count', async () => 'rows');

      expect(connection.query).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('pg_last_wal_replay_lsn'),
        ['0/C8'],
      );
    });

    it('waits in short steps, releasing the connection each time, until the latest change is replayed', async () => {
      const { databaseQueryFetcher, readDatabasePool } = createFetcher(['0/50', '0/5A', '0/64']);
      const queryCallback = vi.fn().mockResolvedValue('rows');

      const queryResult = await databaseQueryFetcher.fetchQueryResult('count', queryCallback);

      expect(queryResult).toBe('rows');
      expect(clock.delaysMs).toEqual([WAL_POSITION_RETRY_DELAY_MS, WAL_POSITION_RETRY_DELAY_MS]);
      expect(queryCallback).toHaveBeenCalledTimes(1);
      expect(readDatabasePool.transaction).toHaveBeenCalledTimes(1);
      expect(readDatabasePool.client.releaseConnection).toHaveBeenCalledTimes(3);
    });

    it('fails as lagging, without running the query, when the read database does not catch up in time', async () => {
      const { databaseQueryFetcher } = createFetcher(['0/28']);
      const queryCallback = vi.fn();

      await expect(databaseQueryFetcher.fetchQueryResult('count', queryCallback)).rejects.toMatchObject({
        reason: DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING,
        details: { requiredLsn: '0/64', replayedLsn: '0/28', waitedMs: WAL_POSITION_RETRY_TIMEOUT_MS },
      });
      expect(queryCallback).not.toHaveBeenCalled();
      expect(clock.nowMs).toBe(WAL_POSITION_RETRY_TIMEOUT_MS);
    });

    it('reports a caller cancellation as cancelled, whatever error the cancelled query raised', async () => {
      const { databaseQueryFetcher, connection } = createFetcher(['0/64']);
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

      await expect(fetch).rejects.toMatchObject({
        reason: DATABASE_READ_ERROR_REASON.READ_CANCELLED,
        cause: queryError,
      });
      expect(connection.end).toHaveBeenCalledTimes(1);
    });

    it('cancels a read that is waiting for the read database when the service shuts down', async () => {
      const { databaseQueryFetcher, shutdownController } = createFetcher(['0/28']);
      const waitingDelay = mockDelay.delay;
      mockDelay.delay = async (...delayArguments) => {
        shutdownController.abort();

        return waitingDelay(...delayArguments);
      };

      await expect(databaseQueryFetcher.fetchQueryResult('count', vi.fn())).rejects.toMatchObject({
        reason: DATABASE_READ_ERROR_REASON.READ_CANCELLED,
      });
    });

    it('passes a query failure through unchanged', async () => {
      const { databaseQueryFetcher, readDatabasePool } = createFetcher(['0/64']);
      const queryError = new Error('syntax error');

      await expect(
        databaseQueryFetcher.fetchQueryResult('count', () => Promise.reject(queryError)),
      ).rejects.toBe(queryError);
      expect(readDatabasePool.client.releaseConnection).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateIsReadDatabaseAvailable', () => {
    it('marks the read database available, and logs its replayed LSN, after its state was read', async () => {
      const { databaseQueryFetcher } = createFetcher(['0/64']);
      const log = vi.spyOn(Logger.prototype, 'log');
      expect(databaseQueryFetcher.getIsReadDatabaseAvailable()).toBe(false);

      await databaseQueryFetcher.updateIsReadDatabaseAvailable();

      expect(databaseQueryFetcher.getIsReadDatabaseAvailable()).toBe(true);
      expect(log).toHaveBeenCalledExactlyOnceWith({ message: 'Read database is available', lsn: '0/64' });
      expect(clock.delaysMs).toEqual([]);
    });

    it('keeps retrying with a delay until the read database answers', async () => {
      const { databaseQueryFetcher, state } = createFetcher(['0/64']);
      const error = vi.spyOn(Logger.prototype, 'error');
      const failingDelay = mockDelay.delay;
      state.connectionError = new Error('connection refused');
      mockDelay.delay = async (...delayArguments) => {
        if (clock.delaysMs.length === 1) state.connectionError = undefined;

        return failingDelay(...delayArguments);
      };

      await databaseQueryFetcher.updateIsReadDatabaseAvailable();

      expect(clock.delaysMs).toEqual([
        READ_DATABASE_CHECK_RETRY_DELAY_MS,
        READ_DATABASE_CHECK_RETRY_DELAY_MS,
      ]);
      expect(error).toHaveBeenCalledTimes(2);
      expect(databaseQueryFetcher.getIsReadDatabaseAvailable()).toBe(true);
    });

    it('stops retrying, and stays unavailable, when the service shuts down', async () => {
      const { databaseQueryFetcher, state, shutdownController } = createFetcher(['0/64']);
      state.connectionError = new Error('connection refused');
      mockDelay.delay = async () => shutdownController.abort();

      await databaseQueryFetcher.updateIsReadDatabaseAvailable();

      expect(databaseQueryFetcher.getIsReadDatabaseAvailable()).toBe(false);
    });
  });
});
