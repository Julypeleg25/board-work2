import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardQuery } from '@herd/contract';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { BoardQueryReader } from '../src/board/query/board-query-reader';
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
  selection: { eagleIds: ['101'] },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 5000,
};
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('Part 3 source membership and spatial contracts', () => {
  it('keeps orphan/duplicate hornet membership for both kinds while catalog lifecycle changes labels only', async () => {
    const trx = await db.transaction();
    try {
      await trx.raw(`UPDATE herd.eagle SET "hornetIds"='["1199","1101","1199"]' WHERE id='101'`);
      await trx.raw(`INSERT INTO herd."bankEagle" SELECT * FROM herd.eagle WHERE id='101'`);
      const rows = async () =>
        (
          await trx.raw<{ rows: { kind: number; ids: string[]; labels: string[] }[] }>(
            `SELECT kind,hornet_ids::text[] AS ids,hornet_trumpets AS labels FROM board.eagle_row WHERE eagle_id=101 ORDER BY kind`,
          )
        ).rows;
      const matching = { ...query, filters: { hornet: ['1199'] }, groupBy: ['HORNET'] as const };
      expect(await rows()).toEqual(
        [0, 1].map((kind) => ({ kind, ids: ['1101', '1199'], labels: ['Sting'] })),
      );
      expect((await boardQueryReader.readBoardResult(matching, trx)).value.total).toBe(1);
      expect((await boardQueryReader.readExactBoardCount(matching, trx)).value).toBe(1);
      await trx.raw(`INSERT INTO zoo.hornet_main(id,trumpet) VALUES ('1199','New label')`);
      expect((await rows()).every((r) => r.labels.join('|') === 'Sting|New label')).toBe(true);
      await trx.raw(`UPDATE zoo.hornet_main SET trumpet='Renamed' WHERE id='1199'`);
      expect((await rows()).every((r) => r.labels.join('|') === 'Sting|Renamed')).toBe(true);
      await trx.raw(`DELETE FROM zoo.hornet_main WHERE id IN ('1199','1101')`);
      expect(await rows()).toEqual([0, 1].map((kind) => ({ kind, ids: ['1101', '1199'], labels: [] })));
      expect((await boardQueryReader.readBoardResult(matching, trx)).value.total).toBe(1);
      expect((await boardQueryReader.readExactBoardCount(matching, trx)).value).toBe(1);
      const changes = await trx.raw<{ rows: { n: number }[] }>(
        `SELECT board.refresh_eagle_rows(0::smallint,ARRAY[101]::text[]) AS n`,
      );
      expect(changes.rows[0].n).toBe(0);
    } finally {
      await trx.rollback();
    }
  });

  it('quarantines malformed raw hornet IDs as a repair obligation instead of dropping membership', async () => {
    const trx = await db.transaction();
    try {
      await trx.raw(`UPDATE herd.eagle SET "hornetIds"='["not-numeric"]' WHERE id='101'`);
      const jobs = await trx.raw<{ rows: { n: number }[] }>(
        `SELECT count(*)::int AS n FROM board.queued_row_refresh WHERE done_at IS NULL AND kind=0`,
      );
      expect(jobs.rows[0].n).toBeGreaterThan(0);
      const projected = await trx.raw<{ rows: { ids: string[] }[] }>(
        `SELECT hornet_ids::text[] AS ids FROM board.eagle_row WHERE kind=0 AND eagle_id=101`,
      );
      expect(projected.rows[0].ids).toEqual(['1101']);
    } finally {
      await trx.rollback();
    }
  });

  it.each(
    [
      [
        { x: 0, y: 0 },
        { x: 2, y: 2 },
        { x: 0, y: 2 },
        { x: 2, y: 0 },
      ],
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
      [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
    ].map((corners) => [corners]),
  )('rejects invalid topology for board and exact count: %j', async (corners) => {
    const invalid = { ...query, filters: { polygons: [corners] } };
    await db.transaction(async (trx) => {
      await expect(boardQueryReader.readBoardResult(invalid, trx)).rejects.toMatchObject({
        reason: 'invalid_polygon',
      });
      await expect(boardQueryReader.readExactBoardCount(invalid, trx)).rejects.toMatchObject({
        reason: 'invalid_polygon',
      });
    });
  });

  it('preserves excluded borders, source serial ordering and already closed rings', async () => {
    await db.transaction(async (trx) => {
      const boundary = {
        ...query,
        filters: {
          polygons: [
            [
              { x: 34.78, y: 32.08 },
              { x: 35, y: 32.08 },
              { x: 35, y: 33 },
              { x: 34.78, y: 33 },
            ],
          ],
        },
      };
      expect((await boardQueryReader.readBoardResult(boundary, trx)).value.total).toBe(0);
      expect((await evaluator.count(boundary, trx)).value).toBe(0);
      const closed = {
        ...query,
        filters: {
          polygons: [
            [
              { x: 34, y: 31, serialNumber: 0 },
              { x: 36, y: 33, serialNumber: 2 },
              { x: 36, y: 31, serialNumber: 1 },
              { x: 34, y: 33, serialNumber: 3 },
              { x: 34, y: 31, serialNumber: 4 },
            ],
          ],
        },
      };
      expect((await boardQueryReader.readBoardResult(closed, trx)).value.total).toBe(1);
      expect((await boardQueryReader.readExactBoardCount(closed, trx)).value).toBe(1);
    });
  });
});
