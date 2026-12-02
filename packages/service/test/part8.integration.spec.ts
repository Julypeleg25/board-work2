import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boardResultSchema, GroupOption, BoardQuery } from '@herd/contract';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import { BoardQueryReader } from '../src/board/query/board-query-reader';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { FilterOptionsRepository } from '../src/board/filter-options/filter-options.repository';
import { PresetExpander } from '../src/board-query/preset-expander';

const db = createTestKnex();
const presets = new PresetExpander(db);
const boardQueryReader = new BoardQueryReader(
  new BoardQueryRepository(db),
  new FilterOptionsRepository(db),
  presets,
);
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('Part 8 actual server result compatibility', () => {
  it.each([1, 5000])('validates every grouping option and maximum-depth tree at limit %i', async (limit) => {
    const options = Object.values(GroupOption).filter((option) => option !== 'HORNET_NAME');
    const configurations: GroupOption[][] = [[], ...options.map((option) => [option]), options];
    for (const groupBy of configurations) {
      const query: BoardQuery = {
        herdEnvironment: 'LOCAL',
        selection: { foxIds: ['301', '302'] },
        filters: {},
        groupBy,
        sort: { field: 'EAGLE_ID', direction: 'ASC' },
        limit,
      };
      const { value } = await db.transaction((trx) => boardQueryReader.readBoardResult(query, trx), {
        isolationLevel: 'repeatable read',
        readOnly: true,
      });
      expect(boardResultSchema.safeParse(value).success, groupBy.join('/')).toBe(true);
      expect(value.total).toBe(3);
      expect(value.truncated).toBe(limit === 1);
      const leafIds = value.eagleIds.length
        ? value.eagleIds
        : Object.values(value.groups).flatMap((group) => group.eagleIds);
      expect(new Set(leafIds).size).toBe(Math.min(3, limit));
    }
  });
});
