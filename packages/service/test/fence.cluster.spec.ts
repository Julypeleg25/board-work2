import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Knex } from 'knex';
import type { DatabaseChangeMonitor } from '../src/database/change-log/database-change-monitor';
import { createDatabasePool } from '../src/database/database-pool.factory';
import { DatabaseQueryFetcher } from '../src/database/database-query-fetcher/database-query-fetcher';
import { WAL_POSITION_RETRY_TIMEOUT_MS } from '../src/database/database-query-fetcher/database-query-fetcher.constants';
import { DATABASE_READ_ERROR_REASON } from '../src/database/database-read.errors';
import { readPrimaryWalLsn } from '../src/database/wal/wal-lsn.queries';
import { loadHerdFixture } from './fixtures/herd-fixture';

const connect = (url: string, poolMax = 4): Knex =>
  createDatabasePool({
    url,
    maxConnections: poolMax,
    acquireTimeoutMs: 5000,
    statementTimeoutMs: 10_000,
    applicationName: 'herd-board-cluster-test',
  });

const primary = connect(
  process.env.HERD_CLUSTER_PRIMARY_URL ?? 'postgres://postgres@127.0.0.1:55434/postgres',
);
const standby = connect(
  process.env.HERD_CLUSTER_STANDBY_URL ?? 'postgres://postgres@127.0.0.1:55435/postgres',
);
const shutdownController = new AbortController();

function fetcher(latestChangeLsn: string): DatabaseQueryFetcher {
  return new DatabaseQueryFetcher(
    standby,
    { getLatestChangeLsn: () => latestChangeLsn } as unknown as DatabaseChangeMonitor,
    shutdownController.signal,
  );
}

const syncValue = (trx: Knex.Transaction) =>
  trx
    .raw<{ rows: { value: string }[] }>('SELECT dataversion::text AS value FROM herd.eagle_sync')
    .then((result) => result.rows[0].value);

async function bumpAndObserve(): Promise<{ value: string; latestChangeLsn: string }> {
  const { rows } = await primary.raw<{ rows: { value: string }[] }>(
    'UPDATE herd.eagle_sync SET dataversion = dataversion + 1 RETURNING dataversion::text AS value',
  );
  const latestChangeLsn = await primary.transaction(readPrimaryWalLsn, {
    isolationLevel: 'repeatable read',
    readOnly: true,
  });
  return { value: rows[0].value, latestChangeLsn };
}

async function waitForReplay(): Promise<void> {
  const target = await primary.transaction(readPrimaryWalLsn);
  for (let i = 0; i < 100; i += 1) {
    const { rows } = await standby.raw<{ rows: { replayed: boolean }[] }>(
      'SELECT pg_last_wal_replay_lsn() >= ?::pg_lsn AS replayed',
      [target],
    );
    if (rows[0].replayed) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the standby did not catch up');
}

const setReplay = (paused: boolean) =>
  standby.raw(paused ? 'SELECT pg_wal_replay_pause()' : 'SELECT pg_wal_replay_resume()');

beforeAll(async () => {
  await loadHerdFixture(primary);
  await waitForReplay();
}, 60_000);

afterAll(async () => {
  await setReplay(false).catch(() => undefined);
  shutdownController.abort();
  await Promise.all([primary.destroy(), standby.destroy()]);
});

describe('the latest change LSN wait', () => {
  it('reads a detected change on the standby once replay passes the latest change LSN', async () => {
    const { value, latestChangeLsn } = await bumpAndObserve();
    await waitForReplay();

    await expect(fetcher(latestChangeLsn).fetchQueryResult('sync_value', syncValue)).resolves.toBe(value);
  });

  it('waits for the standby to replay the latest change LSN before it reads', async () => {
    await setReplay(true);
    try {
      const { value, latestChangeLsn } = await bumpAndObserve();
      let isRead = false;
      const read = fetcher(latestChangeLsn)
        .fetchQueryResult('sync_value', syncValue)
        .finally(() => (isRead = true));

      await new Promise((resolve) => setTimeout(resolve, 1000));
      expect(isRead).toBe(false);

      await setReplay(false);
      await expect(read).resolves.toBe(value);
    } finally {
      await setReplay(false);
    }
  });

  it('fails with READ_DATABASE_LAGGING when the standby does not replay the latest change LSN in time', async () => {
    await setReplay(true);
    try {
      const { latestChangeLsn } = await bumpAndObserve();
      const started = Date.now();

      await expect(fetcher(latestChangeLsn).fetchQueryResult('sync_value', syncValue)).rejects.toMatchObject({
        reason: DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING,
      });
      expect(Date.now() - started).toBeGreaterThanOrEqual(WAL_POSITION_RETRY_TIMEOUT_MS - 50);
    } finally {
      await setReplay(false);
    }
  });
});
