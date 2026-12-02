import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardQuery } from '@herd/contract';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { buildCountStatement, buildSelectedRowsStatement } from '../src/board-query/flat-sql';
import { NO_PRESETS } from '../src/registry/selection-keys';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());
const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: {},
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 10000,
};

describe('selection boundaries at SQL ownership', () => {
  it.each([{}, { campaignId: 7 }])(
    'returns no candidates for an absent selection family %j in every builder',
    async (selection) => {
      const board = await new BoardQueryRepository(db).readBoardRows({ ...query, selection });
      expect(board.ranked).toEqual({ total: 0, eagleIds: [] });
      const count = buildCountStatement({ ...query, selection }, NO_PRESETS);
      expect((await db.raw<{ rows: { total: number }[] }>(count.sql, count.bindings)).rows[0].total).toBe(0);
      const selected = buildSelectedRowsStatement(selection, NO_PRESETS, ['eagle_id']);
      expect((await db.raw<{ rows: unknown[] }>(selected.sql, selected.bindings)).rows).toEqual([]);
    },
  );
  it.each(['foxIds', 'owlIds', 'boarIds'])(
    'ignores null elements in source preset %s without losing valid selected IDs',
    async (column) => {
      const repository = new BoardQueryRepository(db);
      const request = { ...query, selection: { presetIds: ['p1'] } };
      const before = await repository.readBoardRows(request);
      try {
        await db.raw('UPDATE herd.preset SET ??=array_append(??,NULL) WHERE id=?', [column, column, 'p1']);
        expect((await repository.readBoardRows(request)).ranked).toEqual(before.ranked);
      } finally {
        await db.raw('UPDATE herd.preset SET ??=array_remove(??,NULL) WHERE id=?', [column, column, 'p1']);
      }
    },
  );
});
