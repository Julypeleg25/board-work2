import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client } from 'pg';
import { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
const db = createTestKnex(1);
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

it.each(['reset', 'unlock'] as const)(
  'discards a leased rebuild session when %s cleanup fails before returning it to the pool',
  async (failure) => {
    await db.raw(
      "INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source) VALUES(0,NULL,'manual','cleanup-test')",
    );
    const connection: Client = await db.client.acquireConnection();
    const pid = (await connection.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    let ended = false;
    connection.once('end', () => {
      ended = true;
    });
    const original = connection.query;
    connection.query = new Proxy(original, {
      apply(target, receiver, args: unknown[]) {
        if (failure === 'reset' && args[0] === 'RESET statement_timeout')
          throw new Error('injected reset failure');
        if (failure === 'unlock' && typeof args[0] === 'string' && args[0].includes('pg_advisory_unlock'))
          return Promise.resolve({ rows: [{ unlocked: false }] });
        return Reflect.apply(target, receiver, args);
      },
    });
    await db.client.releaseConnection(connection);
    const errors: unknown[] = [];
    const worker = new BoardDataUpdater(
      db,
      { enabled: true, intervalMs: 1000, batch: 1, statementTimeoutMs: 10000 },
      (error) => errors.push(error),
    );
    try {
      await worker.runOnce();
      expect(errors).toHaveLength(1);
      expect(ended).toBe(true);
      const nextPid = (await db.raw<{ rows: { pid: number }[] }>('SELECT pg_backend_pid() AS pid')).rows[0]
        .pid;
      expect(nextPid).not.toBe(pid);
      expect(
        (
          await db.raw<{ rows: { held: boolean }[] }>(
            'SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=? AND locktype=?) AS held',
            [pid, 'advisory'],
          )
        ).rows[0].held,
      ).toBe(false);
      expect((await db('board.queued_row_refresh').where('source', 'cleanup-test').first()).done_at).not.toBeNull();
    } finally {
      await worker.stop();
      connection.query = original;
      if (!ended) await connection.end();
    }
  },
);
