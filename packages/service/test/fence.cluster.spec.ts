// The freshness fence (§7.4) on a real PostgreSQL 14 primary with a streaming hot standby.
// Needs `npm run cluster:up`; run with `npm run test:cluster` (or HERD_CLUSTER_PRIMARY_URL / HERD_CLUSTER_STANDBY_URL).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Knex } from 'knex';
import type { RequiredReadVisibility } from "../src/consistency/read-visibility.types";
import { ConsistentDatabaseReader, ReadVisibilityPolicy } from '../src/consistency/consistent-database-reader';
import { ReadVisibilityTimeoutError } from '../src/consistency/consistent-database-reader.errors';
import { StartupDatabaseSourceGuard } from '../src/consistency/database-source-guard';
import { createDatabaseSourceId, readDatabaseReplicationState } from '../src/consistency/database-replication-state';
import { createKnex } from '../src/database/db-connection-factory';
import { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import { loadHerdFixture } from './fixtures/herd-fixture';

const connect = (url: string, poolMax = 4): Knex =>
  createKnex({ url, poolMax, acquireTimeoutMs: 5000, statementTimeoutMs: 10_000 });

const primary = connect(
  process.env.HERD_CLUSTER_PRIMARY_URL ?? 'postgres://postgres@127.0.0.1:55434/postgres',
);
const standby = connect(
  process.env.HERD_CLUSTER_STANDBY_URL ?? 'postgres://postgres@127.0.0.1:55435/postgres',
);
const guard = new StartupDatabaseSourceGuard(() => readDatabaseReplicationState(primary), 60_000);
const admission = new DatabaseReadAdmission(4);

function reader(options: Partial<ReadVisibilityPolicy> = {}, replica: Knex = standby): ConsistentDatabaseReader {
  return new ConsistentDatabaseReader(replica, primary, guard, admission, {
    maxWaitMs: 600,
    fallback: 'stale',
    backoffBaseMs: 50,
    backoffMaxMs: 200,
    ...options,
  });
}

const syncValue = (trx: Knex.Transaction) =>
  trx
    .raw<{ rows: { value: string }[] }>('SELECT dataversion::text AS value FROM herd.eagle_sync')
    .then((result) => result.rows[0].value);

/** Bumps eagle_sync on the primary and returns the fence of a monitor poll that sees the bump. */
async function bumpAndObserve(on: Knex): Promise<{ value: string; fence: RequiredReadVisibility }> {
  const { rows } = await primary.raw<{ rows: { value: string }[] }>(
    'UPDATE herd.eagle_sync SET dataversion = dataversion + 1 RETURNING dataversion::text AS value',
  );
  const expected = rows[0].value;
  for (let i = 0; i < 100; i += 1) {
    const reading = await on.transaction(async (trx) => {
      const value = await syncValue(trx);
      const snapshot = await trx.raw<{ rows: { xmax: string }[] }>(
        'SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmax',
      );
      const replicationState = await readDatabaseReplicationState(trx);
      const fence: RequiredReadVisibility = {
        databaseSourceId: createDatabaseSourceId(replicationState), lsn: replicationState.lsn, observedOnStandby: replicationState.standby,
        xmax: BigInt(snapshot.rows[0].xmax),
      };
      return { value, fence };
    }, { isolationLevel: 'repeatable read', readOnly: true });
    if (reading.value === expected) return { value: expected, fence: reading.fence };
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the monitor never saw the bump');
}

async function waitForReplay(): Promise<void> {
  const target = (await readDatabaseReplicationState(primary)).lsn;
  for (let i = 0; i < 100; i += 1) {
    if ((await readDatabaseReplicationState(standby)).lsn >= target) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the standby did not catch up');
}

const setReplay = (paused: boolean) =>
  standby.raw(paused ? 'SELECT pg_wal_replay_pause()' : 'SELECT pg_wal_replay_resume()');

beforeAll(async () => {
  await loadHerdFixture(primary);
  await waitForReplay();
  await guard.start();
}, 60_000);

afterAll(async () => {
  await setReplay(false).catch(() => undefined);
  guard.stop();
  await Promise.all([primary.destroy(), standby.destroy()]);
});

describe('positions and lineage on PostgreSQL 14', () => {
  it('reads the role, WAL position and lineage of both backends; the standby belongs to the pinned lineage', async () => {
    const [onPrimary, onStandby] = await Promise.all([readDatabaseReplicationState(primary), readDatabaseReplicationState(standby)]);
    expect(onPrimary.standby).toBe(false);
    expect(onStandby.standby).toBe(true);
    expect(onStandby.systemId).toBe(onPrimary.systemId);
    expect(onStandby.timeline).toBe(onPrimary.timeline);
    expect(guard.checkDatabaseSource(onStandby)).toBe('accepted');
  });
});

describe('the LSN fence (§7.4)', () => {
  it('reads a detected change on the standby once replay passes the fence', async () => {
    const { value, fence } = await bumpAndObserve(primary);
    await waitForReplay();
    const read = await reader().read(fence, syncValue);
    expect(read.replicationStateBeforeRead.standby).toBe(true);
    expect(read.replicationStateBeforeRead.lsn >= fence.lsn).toBe(true);
    expect(read.value).toBe(value);
  });

  it('never returns a standby snapshot behind the fence: STALE after the wait, the change after replay', async () => {
    await setReplay(true);
    try {
      const { value, fence } = await bumpAndObserve(primary);
      const started = Date.now();
      await expect(reader().read(fence, syncValue)).rejects.toBeInstanceOf(ReadVisibilityTimeoutError);
      expect(Date.now() - started).toBeGreaterThanOrEqual(550);

      // With the primary fallback the read returns the change right away from the primary.
      const fallback = await reader({ fallback: 'primary' }).read(fence, syncValue);
      expect(fallback.replicationStateBeforeRead.standby).toBe(false);
      expect(fallback.value).toBe(value);

      await setReplay(false);
      const caughtUp = await reader({ maxWaitMs: 5000 }).read(fence, syncValue);
      expect(caughtUp.replicationStateBeforeRead.standby).toBe(true);
      expect(caughtUp.value).toBe(value);
    } finally {
      await setReplay(false);
    }
  });

  it('checks a standby observation conservatively on the primary: no transaction below its xmax may still run', async () => {
    const holder = await primary.client.acquireConnection();
    try {
      // An open transaction with an xid, started before the observation.
      await primary.raw('BEGIN').connection(holder);
      await primary.raw('SELECT pg_current_xact_id()').connection(holder);

      const { value, fence } = await bumpAndObserve(standby);
      expect(fence.observedOnStandby).toBe(true);
      const onPrimary = reader({}, primary); // replica = primary: the conservative check applies
      await expect(onPrimary.read(fence, syncValue)).rejects.toBeInstanceOf(ReadVisibilityTimeoutError);

      await primary.raw('ROLLBACK').connection(holder);
      const read = await onPrimary.read(fence, syncValue);
      expect(read.value).toBe(value);
    } finally {
      await primary
        .raw('ROLLBACK')
        .connection(holder)
        .catch(() => undefined);
      await primary.client.releaseConnection(holder);
    }
  });
});
