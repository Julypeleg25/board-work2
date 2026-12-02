import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex(3);
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('projection entity-kind protocol', () => {
  it.each([2, 3, -1, null])(
    'rejects nonentity kind %s before writing a flat row or journal event',
    async (kind) => {
      const before = await db('board.change_log').count('* AS n').first();
      await expect(
        db.raw('SELECT board.refresh_eagle_rows(?::smallint,ARRAY[?::bigint])', [kind, ID.e1]),
      ).rejects.toMatchObject({ code: '22023' });
      expect(await db('board.change_log').count('* AS n').first()).toEqual(before);
      await expect(db.raw('SELECT * FROM board.missing_and_leftover_rows(?::smallint)', [kind])).rejects.toMatchObject({
        code: '22023',
      });
    },
  );
  it('leaves invalid SQL fallback jobs pending with a terminal failure instead of marking them done', async () => {
    const inserted = await db.raw<{ rows: { id: string }[] }>(
      "INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source) VALUES(9,ARRAY[?::bigint],'manual','invalid-kind-sql') RETURNING id::text",
      [ID.e1],
    );
    const result = await db.raw<{ rows: { ok: boolean }[] }>('SELECT * FROM board.run_queued_refreshes(1)');
    expect(result.rows[0].ok).toBe(false);
    const job = await db('board.queued_row_refresh').where('id', inserted.rows[0].id).first();
    expect(job).toMatchObject({
      done_at: null,
      processed_count: 0,
      failure_class: 'terminal',
      last_error_code: '22023',
    });
  });
  it('records the same invalid-kind failure through the TypeScript worker without advancing the cursor', async () => {
    const inserted = await db.raw<{ rows: { id: string }[] }>(
      "INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source) VALUES(9,ARRAY[?::bigint],'manual','invalid-kind-worker') RETURNING id::text",
      [ID.e1],
    );
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 1,
      statementTimeoutMs: 10000,
    });
    await worker.runOnce();
    const job = await db('board.queued_row_refresh').where('id', inserted.rows[0].id).first();
    expect(job).toMatchObject({
      done_at: null,
      processed_count: 0,
      failure_class: 'terminal',
      last_error_code: '22023',
    });
  });
});
