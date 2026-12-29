import { setTimeout as delay } from 'node:timers/promises';
import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardMaintenance } from '../../../src/database/maintenance/board-maintenance';
import { MAINTENANCE_JOBS } from '../../../src/database/maintenance/board-maintenance-timer.constants';
import { DatabaseMigrations } from '../../../src/database/migrations/database-migrations';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

const DRAIN_INTERVAL_MS = MAINTENANCE_JOBS[0].intervalMs;

let pool: Knex;
let boardMaintenance: BoardMaintenance;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const queueEagle = (eagleId: string): Promise<unknown> =>
  pool.raw(`INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason) VALUES (?, 'test')`, [eagleId]);

const countQueuedRows = (): Promise<number> =>
  fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue');

describe('BoardMaintenance', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(async () => {
    await loadSeededSource(pool);
    await new DatabaseMigrations([{ reality: 'opr', pool }]).onModuleInit();
    boardMaintenance = new BoardMaintenance([{ reality: 'opr', pool }]);
  });

  afterEach(() => boardMaintenance.onApplicationShutdown());

  it('syncs a queued eagle and keeps the state of the queue for its reality', async () => {
    await pool.raw(`DELETE FROM board.eagle_row WHERE eagle_id = '101'`);
    await queueEagle('101');

    boardMaintenance.onApplicationBootstrap();

    await vi.waitFor(async () => expect(await countQueuedRows()).toBe(0));
    expect(
      await fetchValue(`SELECT count(*)::int AS value FROM board.eagle_row WHERE eagle_id = '101'`),
    ).toBe(1);
    await vi.waitFor(() =>
      expect(boardMaintenance.getQueueState('opr')).toEqual({
        queuedRows: 0,
        failedRows: 0,
        oldestWaitingSeconds: null,
      }),
    );
    expect(boardMaintenance.getQueueState('drl')).toBeUndefined();
  });

  it('syncs an eagle that is queued while it runs, within the drain interval', async () => {
    boardMaintenance.onApplicationBootstrap();
    await vi.waitFor(() => expect(boardMaintenance.getQueueState('opr')).toBeDefined());

    await queueEagle('101');

    await vi.waitFor(async () => expect(await countQueuedRows()).toBe(0), {
      timeout: DRAIN_INTERVAL_MS * 3,
    });
  });

  it('deletes the change-log rows that are older than the retention period and keeps the others', async () => {
    await pool.raw('DELETE FROM board.change_log');
    await pool.raw(
      `INSERT INTO board.change_log (kind, eagle_id, operation, keys, changed_at)
       VALUES (1, 'expired', 'U', '{}', now() - interval '2 days'), (1, 'recent', 'U', '{}', now())`,
    );

    boardMaintenance.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchValue('SELECT array_agg(eagle_id) AS value FROM board.change_log')).toEqual([
        'recent',
      ]),
    );
  });

  it('runs nothing after shutdown', async () => {
    boardMaintenance.onApplicationBootstrap();
    await vi.waitFor(() => expect(boardMaintenance.getQueueState('opr')).toBeDefined());

    boardMaintenance.onApplicationShutdown();
    await queueEagle('101');
    await delay(DRAIN_INTERVAL_MS * 2);

    expect(await countQueuedRows()).toBe(1);
  });
});
