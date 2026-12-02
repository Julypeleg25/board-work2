import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

const membership = async (column: 'wolf_ids' | 'elephant_ids', id: string): Promise<string[]> => {
  const { rows } = await db.raw<{ rows: { ids: string[] }[] }>(
    'SELECT ??::text[] AS ids FROM board.eagle_row WHERE kind=0 AND eagle_id=?::bigint',
    [column, id],
  );
  return rows[0].ids;
};

describe('nullable array elements in source membership deltas', () => {
  it('removes and adds wolf membership when preyIds also contains null', async () => {
    await db.raw('UPDATE herd.wolf SET "preyIds"=ARRAY[?,NULL]::varchar[] WHERE id=?', [ID.fc1, ID.w1]);
    expect(await membership('wolf_ids', ID.e2)).not.toContain(ID.w1);
    await db.raw('UPDATE herd.wolf SET "preyIds"=ARRAY[?,NULL]::varchar[] WHERE id=?', [ID.fc2, ID.w1]);
    expect(await membership('wolf_ids', ID.e1)).not.toContain(ID.w1);
    expect(await membership('wolf_ids', ID.e2)).toContain(ID.w1);
  });

  it('removes and adds elephant membership when eagleIds also contains null', async () => {
    await db.raw('UPDATE herd.elephant SET "eagleIds"=ARRAY[?,NULL]::varchar[] WHERE id=?', [ID.e1, ID.el1]);
    expect(await membership('elephant_ids', ID.e3)).not.toContain(ID.el1);
    await db.raw('UPDATE herd.elephant SET "eagleIds"=ARRAY[?,NULL]::varchar[] WHERE id=?', [ID.e2, ID.el1]);
    expect(await membership('elephant_ids', ID.e1)).not.toContain(ID.el1);
    expect(await membership('elephant_ids', ID.e2)).toContain(ID.el1);
  });
});
