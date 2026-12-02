import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GroupOption, SortOption, type BoardQuery } from '@herd/contract';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { fetchPresetSelection } from '../src/board/query/preset-selection';
import { FilterOptionsRepository } from '../src/board/filter-options/filter-options.repository';
import { EagleEntityRepository } from '../src/eagles/entities/eagle-entity.repository';
import { EagleSearchRepository } from '../src/eagles/lookup/eagle-search.repository';
import { EaglePlanningNamesRepository } from '../src/eagles/lookup/eagle-planning-names.repository';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());
const query = (extra: Partial<BoardQuery> = {}): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['301'] },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  ...extra,
});

describe('standalone SQL consumers against authoritative local DDL', () => {
  it('preserves opaque identity and distinguishes nullable arrays, empty JSON arrays and JSON null', async () => {
    const repository = new EagleEntityRepository();
    await db.transaction(async (transaction) => {
      await transaction.raw(`INSERT INTO herd.eagle(id,"featherCode","mooseId","isGrazing","isTimeCritical",pelt,"reducedEntity")
        VALUES ('0007','fixture-leading-zero','missing-moose',false,false,'{}','{}'),
               ('7','fixture-short-id',NULL,false,false,'{}','{}')`);
      const entities = await repository.fetchEaglesByIds(['0007', '7'], transaction);
      expect(entities.map(({ id }) => id).sort()).toEqual(['0007', '7']);
      for (const value of [null, []]) {
        await transaction('herd.eagle').where({ id: '0007' }).update({ attackableIds: value });
        const [entity] = await repository.fetchEaglesByIds(['0007'], transaction);
        expect(entity.badgers).toEqual([]);
        expect(entity.mooseLocation).toEqual({ longitude: null, latitude: null });
      }
      await transaction.raw(`UPDATE herd.eagle SET "hornetIds"='[]'::jsonb WHERE id='0007'`);
      expect(
        (await transaction.raw(`SELECT jsonb_typeof("hornetIds") AS type FROM herd.eagle WHERE id='0007'`))
          .rows[0].type,
      ).toBe('array');
      // JSON null is a scalar, not an empty membership array; test PostgreSQL representation separately.
      expect(
        (
          await transaction.raw(
            `SELECT jsonb_typeof('null'::jsonb) AS type, 'null'::jsonb IS NULL AS sql_null`,
          )
        ).rows[0],
      ).toEqual({ type: 'null', sql_null: false });
      await transaction('herd.eagle').whereIn('id', ['0007', '7']).delete();
    });
    await expect(
      db.transaction((transaction) =>
        transaction.raw(`UPDATE herd.eagle SET "hornetIds"=NULL WHERE id='101'`),
      ),
    ).rejects.toThrow(/null value/);
    // Source JSON null is legal JSONB. A projection error is retained as queued work, not lost or coerced.
    await db.raw(`UPDATE herd.eagle SET "hornetIds"='null'::jsonb WHERE id='101'`);
    try {
      expect(
        (await db.raw(`SELECT jsonb_typeof("hornetIds") AS type FROM herd.eagle WHERE id='101'`)).rows[0]
          .type,
      ).toBe('null');
      expect((await db('board.eagle_sync_queue').where({ eagle_id: '101' })).length).toBeGreaterThan(0);
      await db.raw('SELECT board.sync_queued_eagles(500)');
      expect(
        (await db('board.eagle_sync_queue').where({ eagle_id: '101' }).first()).failed_attempts,
      ).toBeGreaterThan(0);
    } finally {
      await db.raw(`UPDATE herd.eagle SET "hornetIds"='["1101"]'::jsonb WHERE id='101'`);
      await db.raw('SELECT board.sync_queued_eagles(500)');
    }
    expect(await db('board.eagle_sync_queue').where({ eagle_id: '101' })).toEqual([]);
  });
  it('executes scalar, nullable, relationship and geometry filters using the local column types', async () => {
    const cases: [BoardQuery['filters'], string[]][] = [
      [{ huntStatus: ['NOT'] }, ['101']],
      [{ groveRankOptions: [3] }, ['101']],
      [{ mooseCode: ['AB-100'] }, ['101']],
      [{ otterId: ['601'] }, ['101']],
      [{ isBlocked: ['BLOCKED'] }, ['101']],
      [{ isBlocked: ['NOT_BLOCKED'] }, ['102']],
      [{ onlyExistingSites: true }, ['101', '102']],
      [{ hasPartner: true }, ['101']],
      [{ isTimeCritical: true, fang: ['bite'] }, ['101']],
      [{ latestEventAt: ['true'] }, ['101']],
      [{ hornet: ['1101'] }, ['101']],
      [{ boarFilter: ['501'] }, ['101', '102']],
      [{ wolfFilter: ['701'] }, ['101', '102']],
      [{ hawkFilter: ['801'] }, ['101', '102']],
      [{ roleAndStep: ['unused'] }, []],
      [{ tetherStatus: ['unused'] }, []],
      [{ chosenWolvesStatus: ['unused'] }, []],
      [{ reserveRank: [5] }, ['101']],
      [{ tangle: ['core'] }, ['101', '102']],
      [{ tangleReason: [''] }, ['101']],
      [{ isAlternative: true }, []],
      [{ remark: 'a' }, ['101']],
      [{ clan: 'meadow' }, ['101']],
      [{ policy: true }, ['101']],
      [{ approvalA: [null] }, ['101', '102']],
      [{ approvalB: [null] }, ['101', '102']],
      [{ approvalC: [null] }, ['101', '102']],
      [{ method: [null] }, ['101', '102']],
      [{ coordinationStatus: [null] }, ['101', '102']],
      [
        {
          polygons: [
            [
              { x: 34, y: 32 },
              { x: 35, y: 32 },
              { x: 34.78, y: 33 },
            ],
          ],
        },
        ['101'],
      ],
    ];
    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);
      for (const [filters, expected] of cases) {
        const repository = new BoardQueryRepository();
        const result = await repository.fetchBoardRows(query({ filters }), transaction, presets);
        expect(result.rows.map(({ id }) => id).sort(), JSON.stringify(filters)).toEqual(expected);
        expect(await repository.fetchBoardCount(query({ filters }), transaction, presets)).toBe(
          expected.length,
        );
      }
    });
  });
  it('executes every supported grouping and sort over a nonempty known fixture', async () => {
    const repository = new BoardQueryRepository();
    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);
      for (const group of Object.values(GroupOption)) {
        for (const field of Object.values(SortOption)) {
          const result = await repository.fetchBoardRows(
            query({ groupBy: [group], sort: { field, direction: 'ASC' } }),
            transaction,
            presets,
          );
          expect(result.total).toBe(2);
          expect(result.rows.map(({ id }) => id).sort()).toEqual(['101', '102']);
        }
      }
      expect(await repository.fetchBoardCount(query(), transaction, presets)).toBe(2);
    });
  });

  it('expands presets and reads filter options and lookup contracts in the same local snapshot', async () => {
    await db.transaction(async (transaction) => {
      const selection = { presetIds: ['p1'] };
      const presets = await fetchPresetSelection(selection.presetIds, transaction);
      const board = await new BoardQueryRepository().fetchBoardRows(
        query({ selection }),
        transaction,
        presets,
      );
      expect(board.rows.map(({ id }) => id)).toEqual(['103']);
      const options = await new FilterOptionsRepository().fetchFilterOptions(
        query({ selection: { wolfIds: ['701'] } }),
        transaction,
        presets,
      );
      expect(options.wolves).toContainEqual({ id: '701', name: 'Pack A' });
      const search = new EagleSearchRepository();
      expect((await search.findEagleIdsBySelection(selection, transaction)).sort()).toEqual(['103']);
      expect((await search.findEagleIdsByMooseCode(['101', '102'], 'AB-', transaction)).sort()).toEqual([
        '101',
        '102',
      ]);
      expect(await new EaglePlanningNamesRepository().fetchEaglePlanningNames('101', transaction)).toEqual({
        wolfNames: ['Pack A'],
        hawkNames: ['Hawk One'],
        campaignNames: [],
      });
    });
  });

  it('keeps entity and version SQL aligned and observes a badger content change', async () => {
    const repository = new EagleEntityRepository();
    const before = await db.transaction(async (transaction) => {
      const [entity] = await repository.fetchEaglesByIds(['101'], transaction);
      expect(entity.version).toBe((await repository.fetchEagleVersions(['101'], transaction)).get('101'));
      expect(entity.pelt.stepAndRole).toEqual({ trailStepNumber: '2' });
      expect(entity.badgers).toHaveLength(2);
      return entity.version;
    });
    await db.raw(`UPDATE herd.badger SET pelt='{"part":"updated"}', "updatedAt"=now() WHERE id='bd1'`);
    const after = await db.transaction((transaction) => repository.fetchEaglesByIds(['101'], transaction));
    expect(after[0].version).not.toBe(before);
  });
});
