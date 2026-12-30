import { setTimeout as delay } from 'node:timers/promises';
import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metricsRegistry } from '../../../src/common/metrics/metrics.registry';
import { BoardMaintenance } from '../../../src/database/maintenance/board-maintenance';
import { SYNC_QUEUE_DRAIN_JOB } from '../../../src/database/maintenance/board-maintenance-timer.constants';
import { DatabaseMigrations } from '../../../src/database/migrations/database-migrations';
import { loadMigrationsConfig } from '../../../src/database/migrations/migrations-config';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

const DRAIN_INTERVAL_MS = SYNC_QUEUE_DRAIN_JOB.intervalMs;

let pool: Knex;
let boardMaintenance: BoardMaintenance;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const queueEagle = (eagleId: string): Promise<unknown> =>
  pool.raw(`INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason) VALUES (?, 'test')`, [eagleId]);

const fetchMetric = async (name: string): Promise<unknown> =>
  (await metricsRegistry.getSingleMetric(name)?.get())?.values;

const waitForQueueState = (): Promise<void> =>
  vi.waitFor(async () => expect(await fetchMetric('eagles_db_sync_queue_rows')).toHaveLength(1));

const countQueuedRows = (): Promise<number> =>
  fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue');

describe('BoardMaintenance', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(async () => {
    await loadSeededSource(pool);
    await new DatabaseMigrations([{ reality: 'opr', pool }], loadMigrationsConfig()).onModuleInit();
    metricsRegistry.resetMetrics();
    boardMaintenance = new BoardMaintenance([{ reality: 'opr', pool }], {
      port: 3001,
      databases: [],
      changeLogRetentionHours: 3,
    });
  });

  afterEach(() => boardMaintenance.onApplicationShutdown());

  it('syncs a queued eagle and records the state of the queue for its reality', async () => {
    await pool.raw(`DELETE FROM board.eagle_row WHERE eagle_id = '101'`);
    await queueEagle('101');

    boardMaintenance.onApplicationBootstrap();

    await vi.waitFor(async () => expect(await countQueuedRows()).toBe(0));
    expect(
      await fetchValue(`SELECT count(*)::int AS value FROM board.eagle_row WHERE eagle_id = '101'`),
    ).toBe(1);
    await waitForQueueState();
    for (const name of [
      'eagles_db_sync_queue_rows',
      'eagles_db_sync_queue_failed_rows',
      'eagles_db_sync_queue_oldest_waiting_seconds',
      'eagles_db_maintenance_failures_total',
    ]) {
      expect(await fetchMetric(name)).toEqual([{ value: 0, labels: { reality: 'opr' } }]);
    }
  });

  it('syncs an eagle that is queued while it runs, within the drain interval', async () => {
    boardMaintenance.onApplicationBootstrap();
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

    boardMaintenance.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchValue('SELECT array_agg(eagle_id) AS value FROM board.change_log')).toEqual([
        'recent',
      ]),
    );
  });

  it('counts a failed run, records failed queue rows and keeps running', async () => {
    await pool.raw(`UPDATE herd.eagle SET "hornetIds" = 'null'::jsonb WHERE id = '101'`);
    await pool.raw('ALTER FUNCTION board.delete_expired_change_log_rows(integer, interval) RENAME TO gone');

    boardMaintenance.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchMetric('eagles_db_maintenance_failures_total')).toEqual([
        { value: 1, labels: { reality: 'opr' } },
      ]),
    );
    await vi.waitFor(async () =>
      expect(await fetchMetric('eagles_db_sync_queue_failed_rows')).toEqual([
        { value: expect.any(Number), labels: { reality: 'opr' } },
      ]),
    );
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue')).toBeGreaterThan(0);
    expect(
      await fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue WHERE failed_attempts > 0'),
    ).toBeGreaterThan(0);
  });

  it('runs nothing after shutdown', async () => {
    boardMaintenance.onApplicationBootstrap();
    await waitForQueueState();

    boardMaintenance.onApplicationShutdown();
    await queueEagle('101');
    await delay(DRAIN_INTERVAL_MS * 2);

    expect(await countQueuedRows()).toBe(1);
  });
});
