import { setTimeout as delay } from 'node:timers/promises';
import { loadMigrationsConfig } from '@herd/sql-migrations';
import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metricsRegistry } from '../../../src/common/metrics/metrics.registry';
import { BoardJobs } from '../../../src/database/jobs/board-jobs';
import { SYNC_QUEUE_DRAIN_JOB } from '../../../src/database/jobs/board-jobs.constants';
import { DatabaseMigrations } from '../../../src/database/migrations/database-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../../../src/database/migrations/database-migrations.constants';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

const DRAIN_INTERVAL_MS = SYNC_QUEUE_DRAIN_JOB.intervalMs;

let pool: Knex;
let boardJobs: BoardJobs;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const queueEagle = (eagleId: string): Promise<unknown> =>
  pool.raw(`INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason) VALUES (?, 'test')`, [eagleId]);

const fetchMetric = async (name: string): Promise<unknown> =>
  (await metricsRegistry.getSingleMetric(name)?.get())?.values;

const waitForQueueState = (): Promise<void> =>
  vi.waitFor(async () => expect(await fetchMetric('board_db_sync_queue_rows')).toHaveLength(1));

const countQueuedRows = (): Promise<number> =>
  fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue');

describe('BoardJobs', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(async () => {
    await loadSeededSource(pool);
    await new DatabaseMigrations(
      [{ reality: 'opr', pool }],
      loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION),
    ).onModuleInit();
    metricsRegistry.resetMetrics();
    boardJobs = new BoardJobs([{ reality: 'opr', pool }], {
      port: 3001,
      realityDatabases: [],
      changeLogRetentionMs: 10_800_000,
    });
  });

  afterEach(() => boardJobs.onApplicationShutdown());

  it('syncs a queued eagle and records the state of the queue for its reality', async () => {
    await pool.raw(`DELETE FROM board.eagle_row WHERE eagle_id = '101'`);
    await queueEagle('101');

    boardJobs.onApplicationBootstrap();

    await vi.waitFor(async () => expect(await countQueuedRows()).toBe(0));
    expect(
      await fetchValue(`SELECT count(*)::int AS value FROM board.eagle_row WHERE eagle_id = '101'`),
    ).toBe(1);
    await waitForQueueState();
    for (const name of [
      'board_db_sync_queue_rows',
      'board_db_sync_queue_failed_rows',
      'board_db_sync_queue_oldest_waiting_seconds',
    ]) {
      expect(await fetchMetric(name)).toEqual([{ value: 0, labels: { reality: 'opr' } }]);
    }
    expect(await fetchMetric('board_db_job_failures_total')).toEqual([
      { value: 0, labels: { reality: 'opr', job: 'queue drain' } },
      { value: 0, labels: { reality: 'opr', job: 'change-log cleanup' } },
    ]);
  });

  it('syncs an eagle that is queued while it runs, within the drain interval', async () => {
    boardJobs.onApplicationBootstrap();
    await waitForQueueState();

    await queueEagle('101');

    await vi.waitFor(async () => expect(await countQueuedRows()).toBe(0), {
      timeout: DRAIN_INTERVAL_MS * 3,
    });
  });

  it('deletes the change-log rows that are older than the retention period and keeps the others', async () => {
    await pool.raw('DELETE FROM board.change_log');
    await pool.raw(
      `INSERT INTO board.change_log (kind, eagle_id, operation, keys, changed_at)
       VALUES (1, 'expired', 'U', '{}', now() - interval '4 hours'),
              (1, 'recent', 'U', '{}', now() - interval '2 hours')`,
    );

    boardJobs.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchValue('SELECT array_agg(eagle_id) AS value FROM board.change_log')).toEqual([
        'recent',
      ]),
    );
  });

  it('counts a failed run for its job, records failed queue rows and keeps running', async () => {
    await pool.raw(`UPDATE herd.eagle SET "hornetIds" = 'null'::jsonb WHERE id = '101'`);
    await pool.raw('ALTER FUNCTION board.delete_expired_change_log_rows(integer, interval) RENAME TO gone');

    boardJobs.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchMetric('board_db_job_failures_total')).toEqual([
        { value: 0, labels: { reality: 'opr', job: 'queue drain' } },
        { value: 1, labels: { reality: 'opr', job: 'change-log cleanup' } },
      ]),
    );
    await vi.waitFor(async () =>
      expect(await fetchMetric('board_db_sync_queue_failed_rows')).toEqual([
        { value: expect.any(Number), labels: { reality: 'opr' } },
      ]),
    );
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue')).toBeGreaterThan(0);
    expect(
      await fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue WHERE failed_attempts > 0'),
    ).toBeGreaterThan(0);
  });

  it('runs nothing after shutdown', async () => {
    boardJobs.onApplicationBootstrap();
    await waitForQueueState();

    boardJobs.onApplicationShutdown();
    await queueEagle('101');
    await delay(DRAIN_INTERVAL_MS * 2);

    expect(await countQueuedRows()).toBe(1);
  });
});
