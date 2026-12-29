import type { Knex } from 'knex';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getChangeLogCleanupJob,
  runMaintenanceJobOnce,
  runMaintenanceJobs,
} from '../../src/maintenance/maintenance';
import { SYNC_QUEUE_DRAIN_JOB } from '../../src/maintenance/maintenance.constants';
import {
  connectTestClient,
  createTestDatabase,
  installSeededBoard,
  waitUntil,
} from '../fixtures/database-fixture';

const EAGLE_ID = '101';

let client: Client;
let database: Knex;

const countRows = async (table: string, condition = 'true'): Promise<number> =>
  (
    await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM board.${table} WHERE ${condition}`,
    )
  ).rows[0].count;

const fetchRemark = async (): Promise<string | null> =>
  (
    await client.query<{ remark: string | null }>('SELECT remark FROM board.eagle_row WHERE eagle_id = $1', [
      EAGLE_ID,
    ])
  ).rows[0].remark;

const queueSourceChange = async (remark: string): Promise<void> => {
  await client.query('BEGIN');
  await client.query('SET LOCAL board.inline_limit = 0');
  await client.query('UPDATE herd.eagle SET remark = $1 WHERE id = $2', [remark, EAGLE_ID]);
  await client.query('COMMIT');
};

describe('maintenance jobs', () => {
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

  it('syncs a queued eagle with the queue drain and logs the change', async () => {
    await queueSourceChange('queued change');

    expect(await fetchRemark()).not.toBe('queued change');
    expect(await runMaintenanceJobOnce(database, SYNC_QUEUE_DRAIN_JOB)).toBe(1);
    expect(await fetchRemark()).toBe('queued change');
    expect(await countRows('eagle_sync_queue')).toBe(0);
    expect(await countRows('change_log', `eagle_id = '${EAGLE_ID}'`)).toBeGreaterThan(0);
  });

  it('tries a failed queue row again only after its retry delay', async () => {
    await client.query(
      `INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason, failed_attempts, updated_at)
       VALUES ($1, 'sync_failed', 2, clock_timestamp())`,
      [EAGLE_ID],
    );

    expect(await runMaintenanceJobOnce(database, SYNC_QUEUE_DRAIN_JOB)).toBe(0);
    expect(await countRows('eagle_sync_queue')).toBe(1);

    await client.query(
      `UPDATE board.eagle_sync_queue SET updated_at = clock_timestamp() - interval '19 seconds'`,
    );

    expect(await runMaintenanceJobOnce(database, SYNC_QUEUE_DRAIN_JOB)).toBe(0);

    await client.query(
      `UPDATE board.eagle_sync_queue SET updated_at = clock_timestamp() - interval '21 seconds'`,
    );

    expect(await runMaintenanceJobOnce(database, SYNC_QUEUE_DRAIN_JOB)).toBe(1);
    expect(await countRows('eagle_sync_queue')).toBe(0);
  });

  it('deletes change-log rows older than the retention with the cleanup and keeps the others', async () => {
    await client.query(
      `INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, changed_at)
       VALUES (0, '101', 'U', '{eagle:101}', 2, now() - interval '4 hours'),
              (0, '102', 'U', '{eagle:102}', 2, now() - interval '2 hours')`,
    );

    expect(await runMaintenanceJobOnce(database, getChangeLogCleanupJob(3))).toBe(1);
    expect(await countRows('change_log', `eagle_id = '101'`)).toBe(0);
    expect(await countRows('change_log', `eagle_id = '102'`)).toBe(1);
  });

  it('keeps draining on its interval until it is aborted', async () => {
    const abortController = new AbortController();
    const finished = runMaintenanceJobs(database, vi.fn(), 'opr', 3, abortController.signal);

    try {
      await queueSourceChange('first change');
      await waitUntil(async () => (await fetchRemark()) === 'first change');
      await queueSourceChange('second change');
      await waitUntil(async () => (await fetchRemark()) === 'second change');
    } finally {
      abortController.abort();
      await finished;
    }

    await queueSourceChange('change after the abort');
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(await fetchRemark()).toBe('second change');
    expect(await countRows('eagle_sync_queue')).toBe(1);
  });
});
