import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardQuery, boardResultSchema, MAX_BOARD_ITEMS } from '@herd/contract';
import { BoardQueryReader } from '../src/board/query/board-query-reader';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { FilterOptionsRepository } from '../src/board/filter-options/filter-options.repository';
import { PresetExpander } from '../src/board-query/preset-expander';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
const presets = new PresetExpander(db);
const boardQueryReader = new BoardQueryReader(
  new BoardQueryRepository(db),
  new FilterOptionsRepository(db),
  presets,
);
const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['301', '302'], wolfIds: ['702'] },
  filters: {},
  groupBy: ['MOOSE_MEADOW', 'FOX_NAME'],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 2,
};
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('Part 11 group-first population and full counts', () => {
  it('changes the full count for an excluded descendant while keeping the included prefix stable', async () => {
    await db.transaction(async (trx) => {
      const limited = { ...query, limit: 1 };
      const before = (await boardQueryReader.readBoardResult(limited, trx)).value;
      await trx('herd.moose').where('id', '203').update({ meadow: 'South' });
      const after = (await boardQueryReader.readBoardResult(limited, trx)).value;
      const firstRoot = before.groups[before.rootGroupIds[0]];
      const nextRoot = after.groups[after.rootGroupIds[0]];
      expect(firstRoot).toMatchObject({ eagleCount: 1, fullEagleCount: 3 });
      expect(nextRoot).toMatchObject({ eagleCount: 1, fullEagleCount: 2 });
      expect(before.total).toBe(after.total);
      expect(firstRoot.childIds.flatMap((id) => before.groups[id].eagleIds)).toEqual(
        nextRoot.childIds.flatMap((id) => after.groups[id].eagleIds),
      );
      await trx.rollback();
    });
  });
  it('caps group traversal rather than the global item sort, including hidden descendant counts', async () => {
    const result = await db.transaction(
      async (trx) => (await boardQueryReader.readBoardResult(query, trx)).value,
    );
    expect(boardResultSchema.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({ total: 4, truncated: true, eagleIds: [] });
    const root = result.groups[result.rootGroupIds[0]];
    expect(result.rootGroupIds).toHaveLength(1);
    expect(root).toMatchObject({ key: 'North', eagleCount: 2, fullEagleCount: 3 });
    expect(root.childIds.map((id) => result.groups[id])).toMatchObject([
      { key: 'Den One', eagleIds: ['101'], eagleCount: 1, fullEagleCount: 1 },
      { key: 'Den Two', eagleIds: ['103'], eagleCount: 1, fullEagleCount: 1 },
    ]);
  });

  it('preserves UTF-16 order and distinct null/literal-null identities before the cap', async () => {
    const labels = ['\uE000', '\u{1F600}', 'null', null];
    await db.transaction(async (trx) => {
      const ids = ['101', '102', '103', '105'];
      for (let i = 0; i < ids.length; i += 1) {
        await trx('herd.eagle').where('id', ids[i]).update({ clan: labels[i] });
      }
      const result = (await boardQueryReader.readBoardResult({ ...query, groupBy: ['CLAN'], limit: 3 }, trx))
        .value;
      expect(boardResultSchema.safeParse(result).success).toBe(true);
      expect(result.rootGroupIds.map((id) => result.groups[id].key)).toEqual([null, 'null', '\u{1F600}']);
      expect(result.rootGroupIds.flatMap((id) => result.groups[id].eagleIds)).toEqual(['105', '103', '102']);
      await trx.rollback();
    });
  });

  it('returns a 10k prefix with exact partial-leaf counts over 60k synthetic matches', async () => {
    // Direct flat rows isolate the read algorithm; these are not production/source-relationship evidence.
    await db.transaction(async (trx) => {
      await trx.raw(`INSERT INTO board.eagle_row
        (kind,eagle_id,feather_code,moose_id,fox_id,clan,fang,grove_rank,updated_at,version)
        SELECT 0, 100000+i, md5(i::text)::uuid, 201, 999, CASE WHEN i<=17000 THEN 'A' ELSE 'Z' END,
          CASE WHEN i<=7000 THEN 'first' ELSE 'second' END, 60001-i, now(), now()
        FROM generate_series(1,60000) i`);
      const large = {
        ...query,
        selection: { foxIds: ['999'] },
        groupBy: ['CLAN', 'FANG'] as const,
        limit: MAX_BOARD_ITEMS,
      };
      const result = (await boardQueryReader.readBoardResult(large, trx)).value;
      expect(boardResultSchema.safeParse(result).success).toBe(true);
      expect(result.total).toBe(60000);
      const root = result.groups[result.rootGroupIds[0]];
      expect(root).toMatchObject({ key: 'A', eagleCount: 10000, fullEagleCount: 17000 });
      const leaves = root.childIds.map((id) => result.groups[id]);
      expect(leaves).toMatchObject([
        { key: 'first', eagleCount: 7000, fullEagleCount: 7000 },
        { key: 'second', eagleCount: 3000, fullEagleCount: 10000 },
      ]);
      expect(leaves[0].eagleIds[0]).toBe('107000');
      expect(leaves[1].eagleIds[0]).toBe('117000');
      expect(leaves[1].eagleIds.at(-1)).toBe('114001');
      expect((await boardQueryReader.readExactBoardCount(large, trx)).value).toBe(result.total);
      await trx.rollback();
    });
  });
});
