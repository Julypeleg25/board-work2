import { boardDataUpdateSql } from '../src/database/refresh-queue/board-data-updater.queries';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Knex } from 'knex';
import { loadServiceConfig } from '../src/config/service-config';
import {
  isBoardDataUpdaterHealthy,
  BoardDataUpdateHealth,
  BoardDataUpdater,
} from '../src/database/refresh-queue/board-data-updater';

afterEach(() => {
  vi.useRealTimers();
});

const options = { enabled: true, intervalMs: 1000, batch: 20, statementTimeoutMs: 60_000 };

/** A Knex stand-in whose every statement fails (an unreachable primary). */
function unreachable(): { db: Knex; calls: () => number } {
  let calls = 0;
  const fail = async () => {
    calls += 1;
    throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });
  };
  const db = {
    transaction: fail,
    raw: fail,
    client: { acquireConnection: fail, releaseConnection: async () => undefined },
    destroy: async () => undefined,
  } as unknown as Knex;
  return { db, calls: () => calls };
}

describe('RepairWorker (no database)', () => {
  it('removes its shutdown deadline timer when there is no work left to await', async () => {
    vi.useFakeTimers();
    const { db } = unreachable();
    const worker = new BoardDataUpdater(db, options);
    await worker.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does nothing when disabled', () => {
    vi.useFakeTimers();
    const transaction = vi.fn();
    const worker = new BoardDataUpdater({ transaction } as unknown as Knex, {
      ...options,
      enabled: false,
    });
    worker.start();
    vi.advanceTimersByTime(10_000);
    expect(transaction).not.toHaveBeenCalled();
    expect(worker.health().enabled).toBe(false);
  });

  it('reports a failed round by code only, keeps running, and stays unhealthy until the backlog is read', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const { db, calls } = unreachable();
    const worker = new BoardDataUpdater(db, options, (error) => errors.push(error));
    worker.start();
    await vi.advanceTimersByTimeAsync(0);
    const health = worker.health();
    expect(health.lastErrorCode).toBe('ECONNREFUSED');
    expect(JSON.stringify(health)).not.toContain('10.0.0.1'); // no raw error text on /health/dependencies
    expect(isBoardDataUpdaterHealthy(health, Date.now(), options.intervalMs)).toBe(false);
    const afterFirst = calls();
    expect(afterFirst).toBe(2); // the work and, separately, the backlog read
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls()).toBe(2 * afterFirst);
    expect(errors).toHaveLength(4);
    await worker.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls()).toBe(2 * afterFirst);
  });

  it('starts the next round at once after repairing a row, and waits the interval when the queue is empty', async () => {
    vi.useFakeTimers();
    const queue = [
      { id: '1', kind: 0, eagle_ids: ['101'], log_card_change: false, processed_count: 0, total_count: 1 },
    ];
    let picks = 0;
    const trx = {
      raw: async (sql: string) => {
        if (sql.includes('pg_try_advisory_xact_lock')) return { rows: [{ held: true }] };
        if (sql.includes('delete_old_change_log_rows') || sql === boardDataUpdateSql.pruneCompleted)
          return { rows: [{ deleted: '0' }] };
        if (sql.includes('FROM board.queued_row_refresh') && sql.includes('FOR UPDATE SKIP LOCKED')) {
          picks += 1;
          return { rows: queue.splice(0, 1) };
        }
        return { rows: [] };
      },
    };
    const db = {
      transaction: async (work: (t: typeof trx) => Promise<unknown>) => work(trx),
      raw: async () => ({ rows: [{ pending: '0', given_up: '0', delayed: '0', oldest: null }] }),
      client: {
        acquireConnection: async () => ({ query: async () => ({ rows: [{ held: false }] }) }),
        releaseConnection: async () => undefined,
      },
    } as unknown as Knex;
    const worker = new BoardDataUpdater(db, options);
    worker.start();
    await vi.advanceTimersByTimeAsync(10); // round 1: the row, then empty; round 2 at once: empty
    expect(picks).toBe(3);
    await vi.advanceTimersByTimeAsync(options.intervalMs - 100);
    expect(picks).toBe(3); // no spinning on an empty queue
    await vi.advanceTimersByTimeAsync(200);
    expect(picks).toBe(4);
    await worker.stop();
  });

  it('skips a round while the previous one still runs', async () => {
    let release: () => void = () => undefined;
    const transaction = vi.fn(() => new Promise<string>((resolve) => (release = () => resolve('busy'))));
    const worker = new BoardDataUpdater(
      { transaction, raw: async () => ({ rows: [] }) } as unknown as Knex,
      options,
    );
    const first = worker.runOnce();
    expect(await worker.runOnce()).toBe(false);
    release();
    await first;
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});

describe('isBoardDataUpdaterHealthy', () => {
  const now = 1_000_000;
  const fresh: BoardDataUpdateHealth = {
    enabled: true,
    runs: 1,
    repaired: 0,
    failed: 0,
    rebuilds: 0,
    pending: 0,
    givenUp: 0,
    backlogReadAt: now - 1000,
  };
  it.each<[string, Partial<BoardDataUpdateHealth>, boolean]>([
    ['a fresh, empty backlog', {}, true],
    ['a given-up row', { givenUp: 1 }, false],
    ['an old pending row', { oldestPendingAgeSeconds: 600 }, false],
    ['an unknown backlog', { backlogReadAt: undefined }, false],
    ['a stale backlog read', { backlogReadAt: now - 120_000 }, false],
    ['a recent failure', { lastErrorAt: now - 2000, lastErrorCode: 'XX000' }, false],
    ['an old failure', { lastErrorAt: now - 120_000, lastErrorCode: 'XX000' }, true],
  ])('%s', (_name, patch, healthy) => {
    expect(isBoardDataUpdaterHealthy({ ...fresh, ...patch }, now, 1000)).toBe(healthy);
  });
});

describe('configuration schema', () => {
  it.each<[string, Record<string, string>, RegExp]>([
    [
      'a read URL that is not postgres://',
      { HERD_PG_URL: 'mysql://x' },
      /database\.url: must be a postgres:\/\/ URL/,
    ],
    [
      'any automatic history URL',
      { HERD_PATRONI_URL: 'https://unused' },
      /HERD_PATRONI_URL: automatic history switching is unsupported/,
    ],
    [
      'an unknown fallback',
      { HERD_FENCE_FALLBACK: 'replica' },
      /HERD_FENCE_FALLBACK must be one of primary, stale/,
    ],
    [
      'a non-boolean repair switch',
      { HERD_REPAIR_ENABLED: 'yes' },
      /HERD_REPAIR_ENABLED must be one of true, false/,
    ],
    ['a repair interval below 100 ms', { HERD_REPAIR_INTERVAL_MS: '50' }, /repair\.intervalMs/],
    ['a negative number', { HERD_PG_POOL_MAX: '-1' }, /HERD_PG_POOL_MAX must be a non-negative integer/],
    [
      'read admission consuming pool headroom',
      {
        HERD_PG_URL: 'postgres://postgres@localhost/postgres',
        HERD_PG_POOL_MAX: '7',
        HERD_READ_CONCURRENCY: '7',
      },
      /HERD_READ_CONCURRENCY/,
    ],
    [
      'a tiny selection budget',
      { HERD_SELECTION_BUDGET_BYTES: '10' },
      /HERD_SELECTION_BUDGET_BYTES must be at least 1024/,
    ],
  ])('refuses %s', (_name, env, message) => {
    expect(() => loadServiceConfig(env)).toThrow(message);
  });

  it('accepts the defaults and reads the new repair, count and selection settings', () => {
    const config = loadServiceConfig({ HERD_REPAIR_ENABLED: 'false', HERD_COUNT_MIN_REFRESH_MS: '3000' });
    expect(config.boardDataUpdates).toMatchObject({ enabled: false, intervalMs: 5000, batch: 20 });
    expect(config.count.minRefreshMs).toBe(3000);
    expect(config.admission.selectionBudgetBytes).toBe(64 * 1024 * 1024);
  });
});
