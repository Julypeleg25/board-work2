import { afterAll, beforeEach, expect, it } from 'vitest';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
beforeEach(() => loadHerdFixture(db));
afterAll(() => db.destroy());

it.each([
  `UPDATE herd.wolf SET "hawkIds"=ARRAY['801','801',NULL] WHERE id='701'`,
  `UPDATE herd.wolf SET "preyIds"=ARRAY['00000000-0000-4000-8000-000000000002',NULL,
    '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-0000000000ff'] WHERE id='701'`,
  `UPDATE herd.preset SET "foxIds"=ARRAY['302',NULL,'302'],"owlIds"=ARRAY[NULL]::varchar[] WHERE id='p1'`,
])('does not fan out, queue or invalidate options for equivalent membership sets: %s', async (statement) => {
  await db.transaction(async (transaction) => {
    await transaction.raw(`SET LOCAL board.inline_limit='0'`);
    await transaction.raw(statement);
  });
  expect((await db.raw('SELECT count(*)::int AS count FROM board.change_log')).rows[0].count).toBe(0);
  expect((await db.raw('SELECT count(*)::int AS count FROM board.queued_row_refresh')).rows[0].count).toBe(0);
});

it('retains fanout and options invalidation when hawk membership actually changes', async () => {
  await db.transaction(async (transaction) => {
    await transaction.raw(`SET LOCAL board.inline_limit='0'`);
    await transaction.raw(`UPDATE herd.wolf SET "hawkIds"=ARRAY['802',NULL,'802'] WHERE id='701'`);
  });
  expect(
    (
      await db.raw(
        'SELECT kind,ARRAY(SELECT item::text FROM unnest(eagle_ids) item ORDER BY item) AS eagle_ids FROM board.queued_row_refresh',
      )
    ).rows,
  ).toEqual([{ kind: 0, eagle_ids: ['101', '102'] }]);
  expect((await db.raw('SELECT kind,source_table FROM board.change_log')).rows).toEqual([
    { kind: 3, source_table: 'wolf' },
  ]);
});
