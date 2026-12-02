import { afterEach, expect, it, vi } from 'vitest';
import { Knex } from 'knex';
import { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
afterEach(() => vi.useRealTimers());
it('bounds stop even when the cancellation query itself never answers, retaining rebuild session ownership', async () => {
  vi.useFakeTimers();
  let cancel: () => void = () => undefined;
  let rejectRebuild: (error: Error) => void = () => undefined;
  let rebuilding = false;
  let released = false;
  const cancellation = new Promise((resolve) => {
    cancel = () => resolve({ rows: [] });
  });
  const call = new Promise((_resolve, reject) => {
    rejectRebuild = reject;
  });
  const connection = {
    query: async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ held: true }] };
      if (sql.includes('FROM board.queued_row_refresh')) return { rows: [{ id: '1', kind: 0 }] };
      if (sql.includes('pg_backend_pid')) return { rows: [{ pid: 42 }] };
      if (sql.startsWith('CALL')) {
        rebuilding = true;
        return call;
      }
      if (sql.includes('pg_advisory_unlock')) return { rows: [{ unlocked: true }] };
      return { rows: [] };
    },
  };
  const db = {
    transaction: async (work: (trx) => Promise<unknown>) =>
      work({ raw: async () => ({ rows: [{ held: false }] }) }),
    raw: (sql: string, bindings: unknown[]) => {
      if (sql.includes('pg_cancel_backend')) return cancellation;
      if (sql.includes('count(*) FILTER'))
        return Promise.resolve({ rows: [{ pending: '1', given_up: '0', delayed: '0', oldest: 0 }] });
      return { toSQL: () => ({ toNative: () => ({ sql, bindings }) }) };
    },
    client: {
      acquireConnection: async () => connection,
      releaseConnection: async () => {
        released = true;
      },
    },
  } as unknown as Knex;
  const worker = new BoardDataUpdater(db, {
    enabled: true,
    intervalMs: 1000,
    batch: 1,
    statementTimeoutMs: 1000,
  });
  await worker.runOnce(false);
  for (let step = 0; step < 10; step++) await Promise.resolve();
  expect(rebuilding).toBe(true);
  let stopped = false;
  const stop = worker.stop(25).then(() => {
    stopped = true;
  });
  try {
    await vi.advanceTimersByTimeAsync(25);
    expect(stopped).toBe(true);
    expect(released).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    cancel();
    rejectRebuild(new Error('cancelled'));
    await stop;
    await worker.stop(25);
  }
  expect(released).toBe(true);
});
