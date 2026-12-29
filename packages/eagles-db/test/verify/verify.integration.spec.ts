import type { Knex } from 'knex';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrimaryDatabase } from '../../src/database/primary-database';
import { getFailedChecks, verifyDatabase, verifyUntilAborted } from '../../src/verify/verify';
import type { VerifyResult } from '../../src/verify/verify.types';
import {
  connectTestClient,
  createTestDatabase,
  installSeededBoard,
  installSourceSchema,
  waitUntil,
} from '../fixtures/database-fixture';

const TRIGGER_CHECK = 'board triggers installed and always enabled';

let client: Client;
let database: Knex;

describe('verifyDatabase', () => {
  beforeAll(async () => {
    client = await connectTestClient();
    database = createTestDatabase();
  });

  afterAll(async () => {
    await client.end();
    await database.destroy();
  });

  beforeEach(async () => {
    await installSeededBoard(client, database);
  });

  it('passes every check on a migrated database and reports an empty queue', async () => {
    expect(await verifyDatabase(database)).toEqual({
      checks: [
        { name: 'the verify ran', passed: true },
        { name: 'board objects installed', passed: true },
        { name: TRIGGER_CHECK, passed: true, detail: '57 of 57 installed, 0 not always enabled' },
        { name: 'no invalid index on the board or source tables', passed: true },
      ],
      syncQueue: { queuedRows: 0, failingRows: 0, oldestAgeSeconds: 0 },
    });
  });

  it('fails the trigger check when a source table was replaced and lost its triggers', async () => {
    await client.query('CREATE TABLE herd.otter_copy (LIKE herd.otter INCLUDING ALL)');
    await client.query('DROP TABLE herd.otter CASCADE');
    await client.query('ALTER TABLE herd.otter_copy RENAME TO otter');

    expect(getFailedChecks(await verifyDatabase(database))).toEqual([
      { name: TRIGGER_CHECK, passed: false, detail: '54 of 57 installed, 0 not always enabled' },
    ]);
  });

  it('fails the trigger check when a trigger is not always enabled', async () => {
    await client.query('ALTER TABLE herd.eagle ENABLE TRIGGER board_after_update');

    expect(getFailedChecks(await verifyDatabase(database))).toEqual([
      { name: TRIGGER_CHECK, passed: false, detail: '57 of 57 installed, 1 not always enabled' },
    ]);
  });

  it('fails the index check and names an invalid index', async () => {
    await client.query(
      `UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'board.eagle_row_fox'::regclass`,
    );

    expect(getFailedChecks(await verifyDatabase(database))).toEqual([
      {
        name: 'no invalid index on the board or source tables',
        passed: false,
        detail: 'board.eagle_row_fox',
      },
    ]);
  });

  it('fails the object and trigger checks on a database with no board, and reads no queue', async () => {
    await installSourceSchema(client);

    const result = await verifyDatabase(database);

    expect(getFailedChecks(result).map((check) => check.name)).toEqual([
      'board objects installed',
      TRIGGER_CHECK,
    ]);
    expect(result.syncQueue).toBeUndefined();
  });

  it('reports the queued rows, the failing ones and the age of the oldest', async () => {
    await client.query(
      `INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason, failed_attempts, created_at)
       VALUES ('101', 'large_statement', 0, clock_timestamp() - interval '90 seconds'),
              ('102', 'sync_failed', 3, clock_timestamp())`,
    );

    const { syncQueue } = await verifyDatabase(database);

    expect(syncQueue).toMatchObject({ queuedRows: 2, failingRows: 1 });
    expect(syncQueue?.oldestAgeSeconds).toBeGreaterThanOrEqual(90);
    expect(syncQueue?.oldestAgeSeconds).toBeLessThan(120);
  });

  it('reports a failed check, and does not throw, when the database cannot be reached', async () => {
    const unreachableDatabase = createPrimaryDatabase('postgres://postgres@127.0.0.1:1/postgres');

    try {
      expect(await verifyDatabase(unreachableDatabase)).toEqual({
        checks: [{ name: 'the verify ran', passed: false, detail: expect.stringContaining('ECONNREFUSED') }],
      });
    } finally {
      await unreachableDatabase.destroy();
    }
  });

  it('verifies again on its interval, reports each result and logs failed checks, until it is aborted', async () => {
    const results: VerifyResult[] = [];
    const log = vi.fn();
    const abortController = new AbortController();
    const finished = verifyUntilAborted(
      database,
      (result) => results.push(result),
      log,
      abortController.signal,
      20,
    );

    try {
      await waitUntil(async () => results.length >= 2);

      expect(results.every((result) => getFailedChecks(result).length === 0)).toBe(true);
      expect(log).not.toHaveBeenCalled();

      await client.query('ALTER TABLE herd.eagle DISABLE TRIGGER board_after_update');
      await waitUntil(async () => getFailedChecks(results[results.length - 1]).length === 1);

      expect(log).toHaveBeenCalledWith('error', 'The verify found failed checks', {
        failedChecks: [
          { name: TRIGGER_CHECK, passed: false, detail: '57 of 57 installed, 1 not always enabled' },
        ],
      });
    } finally {
      abortController.abort();
      await finished;
    }

    const reportedResults = results.length;

    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(results.length).toBe(reportedResults);
  });
});
