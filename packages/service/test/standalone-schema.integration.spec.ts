import { GroupOption, SortOption, type BoardFilterOptions, type BoardQuery } from '@herd/models';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFilterOptionsStatement } from '../src/board/sql/filter-options.sql';
import { buildBoardStatement, buildCountStatement } from '../src/board/sql/board-query.sql';
import type { BoardCountRow, BoardRowsResult } from '../src/board/query/board-query.types';
import type { ExpandedPresetSelection } from '../src/eagle-selection/preset-selection.types';
import { fetchRows } from '../src/database/sql.utils';
import { fetchPresetSelection } from '../src/eagle-selection/preset-selection.queries';
import { fetchEaglesByIds, fetchEagleVersions } from '../src/eagles/entities/eagle-entity.queries';
import { fetchEaglePlanningNames } from '../src/eagles/lookup/eagle-planning-names.queries';
import { fetchEagleIdsBySelection } from '../src/eagles/lookup/bank-eagle-ids.queries';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();

const query = (extra: Partial<BoardQuery> = {}): BoardQuery => ({
  characterType: 'OPERATIONAL',
  selection: { eagleIds: ['101', '102'] },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  ...extra,
});

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

const fetchBoardRows = async (
  boardQuery: BoardQuery,
  transaction: Knex.Transaction,
  presets: ExpandedPresetSelection,
  resultLimit = 10_000,
): Promise<BoardRowsResult> =>
  (await fetchRows<BoardRowsResult>(transaction, buildBoardStatement(boardQuery, presets, resultLimit)))[0];

const fetchBoardCount = async (
  boardQuery: BoardQuery,
  transaction: Knex.Transaction,
  presets: ExpandedPresetSelection,
): Promise<number> =>
  (await fetchRows<BoardCountRow>(transaction, buildCountStatement(boardQuery, presets)))[0].total;

describe('repository SQL against the installed schema', () => {
  it('keeps ids that differ only by leading zeros apart, reads null and empty attackable ids as no badgers, and keeps an eagle with a JSON null hornet list queued as failed', async () => {
    await db.transaction(async (transaction) => {
      await transaction.raw(`INSERT INTO herd.eagle(id,"featherCode","mooseId","isGrazing","isTimeCritical",pelt,"reducedEntity")
        VALUES ('0007','fixture-leading-zero','missing-moose',false,false,'{}','{}'),
               ('7','fixture-short-id',NULL,false,false,'{}','{}')`);
      const entities = await fetchEaglesByIds(['0007', '7'], transaction);
      expect(entities.map(({ id }) => id).sort()).toEqual(['0007', '7']);
      for (const value of [null, []]) {
        await transaction('herd.eagle').where({ id: '0007' }).update({ attackableIds: value });
        const [entity] = await fetchEaglesByIds(['0007'], transaction);
        expect(entity.badgers).toEqual([]);
        expect(entity.mooseLocation).toEqual({ longitude: null, latitude: null });
      }
      await transaction('herd.eagle').whereIn('id', ['0007', '7']).delete();
    });
    await expect(
      db.transaction((transaction) =>
        transaction.raw(`UPDATE herd.eagle SET "hornetIds"=NULL WHERE id='101'`),
      ),
    ).rejects.toThrow(/null value/);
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
      await db('board.eagle_sync_queue').where({ eagle_id: '101' }).update({ retry_at: null });
      await db.raw('SELECT board.sync_queued_eagles(500)');
    }
    expect(await db('board.eagle_sync_queue').where({ eagle_id: '101' })).toEqual([]);
  });

  it('selects the eagles that each filter matches', async () => {
    await db.raw(`UPDATE herd.eagle SET "roleAndStep"='scout', "tetherStatus"='tied', "chosenWolvesStatus"='chosen',
      "isAlternative"=true, "isGrazing"=true, "approvalA"='a1', "approvalB"='b1', "approvalC"='c1', method='net',
      "coordinationStatus"='done' WHERE id='102'`);
    await db.raw('SELECT board.sync_queued_eagles(500)');

    const cases: [BoardQuery['filters'], string[]][] = [
      [{ huntStatus: ['NOT'] }, ['101']],
      [{ groveRankOptions: [3] }, ['101']],
      [{ mooseCodes: ['AB-100'] }, ['101']],
      [{ otterId: ['601'] }, ['101']],
      [{ isPrevented: ['BLOCKED'] }, ['101']],
      [{ isPrevented: ['NOT_BLOCKED'] }, ['102']],
      [{ onlyExistingSites: true }, ['101', '102']],
      [{ hasPartner: true }, ['101']],
      [{ isTimeCritical: true, fang: ['bite'] }, ['101']],
      [{ latestEventAt: { isPresent: true } }, ['101']],
      [{ hornet: ['1101'] }, ['101']],
      [{ boarFilter: ['501'] }, ['101', '102']],
      [{ wolfFilter: ['701'] }, ['101', '102']],
      [{ hawkFilter: ['801'] }, ['101', '102']],
      [{ roleAndStep: ['scout'] }, ['102']],
      [{ tetherStatus: ['tied'] }, ['102']],
      [{ chosenWolvesStatus: ['chosen'] }, ['102']],
      [{ isGrazingOptions: true }, ['102']],
      [{ isGrazingOptions: false }, ['101']],
      [{ latestEventAt: { from: '2026-11-17T00:00:00Z', to: '2026-11-18T00:00:00Z' } }, ['101']],
      [{ latestEventAt: { isPresent: false } }, ['102']],
      [{ policy: false }, ['102']],
      [{ hasPartner: false }, ['102']],
      [{ reserveRank: [5] }, ['101']],
      [{ tangle: ['core'] }, ['101', '102']],
      [{ tangleReason: [''] }, ['101']],
      [{ isAlternativeOptions: true }, ['102']],
      [{ remark: ['a'] }, ['101']],
      [{ clan: ['meadow', 'none'] }, ['101']],
      [{ policy: true }, ['101']],
      [{ approvalA: ['a1'] }, ['102']],
      [{ approvalA: [null] }, ['101']],
      [{ approvalB: ['b1'] }, ['102']],
      [{ approvalB: [null] }, ['101']],
      [{ approvalC: ['c1'] }, ['102']],
      [{ approvalC: [null] }, ['101']],
      [{ method: ['net'] }, ['102']],
      [{ method: [null] }, ['101']],
      [{ coordinationStatus: ['done'] }, ['102']],
      [{ coordinationStatus: [null] }, ['101']],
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
    try {
      await db.transaction(async (transaction) => {
        const presets = await fetchPresetSelection(undefined, transaction);
        for (const [filters, expected] of cases) {
          const result = await fetchBoardRows(query({ filters }), transaction, presets);
          expect(result.rows.map(({ id }) => id).sort(), JSON.stringify(filters)).toEqual(expected);
          expect(await fetchBoardCount(query({ filters }), transaction, presets)).toBe(expected.length);
        }
      });
    } finally {
      await loadHerdFixture(db);
    }
  });

  it('shows an eagle without a moose on the board and in the count, and leaves it out when only existing sites are asked for', async () => {
    const selection = { foxIds: ['301'] };
    const cases: [BoardQuery['filters'], string[]][] = [
      [{}, ['101', '102', '104']],
      [{ onlyExistingSites: true }, ['101', '102']],
      [{ mooseCodes: ['AB-100'] }, ['101']],
    ];

    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);

      for (const [filters, expected] of cases) {
        const boardQuery = query({ selection, filters });
        const result = await fetchBoardRows(boardQuery, transaction, presets);

        expect(
          result.rows.map(({ id }) => id),
          JSON.stringify(filters),
        ).toEqual(expected);
        expect(await fetchBoardCount(boardQuery, transaction, presets)).toBe(expected.length);
      }
    });
  });

  it('adds the eagles of foxes, owls, boars, wolves and hawks, and narrows them by eagle ids, elephants and campaign', async () => {
    const cases: [BoardQuery['selection'], string[]][] = [
      [{ owlIds: ['401'] }, ['101', '102', '104']],
      [{ boarIds: ['501'] }, ['101', '102', '104']],
      [{ wolfIds: ['702'] }, ['102', '105']],
      [{ hawkIds: ['802'] }, ['102', '105']],
      [{ elephantIds: ['1001'] }, ['101', '103']],
      [{ eagleIds: ['103', '105'] }, ['103', '105']],
      [{ foxIds: ['302'], wolfIds: ['702'] }, ['102', '103', '105']],
      [{ foxIds: ['301'], elephantIds: ['1001'] }, ['101']],
      [{ foxIds: ['301'], campaignId: 7 }, ['102']],
      [{ campaignId: 7 }, []],
    ];

    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);

      for (const [selection, expected] of cases) {
        const result = await fetchBoardRows(query({ selection }), transaction, presets);

        expect(
          result.rows.map(({ id }) => id),
          JSON.stringify(selection),
        ).toEqual(expected);
      }
    });
  });

  it('names a wolf, hawk or boar group after the selected ones only, and puts an eagle with none of them in the group of no value', async () => {
    const cases: [BoardQuery['selection'], GroupOption, [id: string, groupKey: string | null][]][] = [
      [
        { wolfIds: ['701'] },
        'WOLF',
        [
          ['101', 'Pack A'],
          ['102', 'Pack A'],
        ],
      ],
      [
        { wolfIds: ['702'], foxIds: ['301'] },
        'WOLF',
        [
          ['102', 'Pack B'],
          ['105', 'Pack B'],
          ['101', null],
          ['104', null],
        ],
      ],
      [
        { hawkIds: ['801'] },
        'HAWK',
        [
          ['101', 'Hawk One'],
          ['102', 'Hawk One'],
        ],
      ],
      [
        { hawkIds: ['802'], foxIds: ['301'] },
        'HAWK',
        [
          ['102', 'Hawk Two'],
          ['105', 'Hawk Two'],
          ['101', null],
          ['104', null],
        ],
      ],
      [
        { boarIds: ['501'] },
        'BOAR',
        [
          ['101', 'Boar One'],
          ['102', 'Boar One'],
          ['104', 'Boar One'],
        ],
      ],
      [
        { boarIds: ['502'], foxIds: ['301'] },
        'BOAR',
        [
          ['103', 'Boar Two'],
          ['101', null],
          ['102', null],
          ['104', null],
        ],
      ],
    ];

    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);

      for (const [selection, group, expected] of cases) {
        const result = await fetchBoardRows(query({ selection, groupBy: [group] }), transaction, presets);

        expect(
          result.rows.map(({ id, g0 }) => [id, g0]),
          JSON.stringify(selection),
        ).toEqual(expected);
      }
    });
  });

  it('groups inside each group and counts the eagles of every level', async () => {
    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);
      const result = await fetchBoardRows(
        query({ groupBy: ['TANGLE', 'GROVE_RANK_FILTER'] }),
        transaction,
        presets,
      );

      expect(result.rows.map(({ id, g0, n0, g1, n1 }) => [id, g0, n0, g1, n1])).toEqual([
        ['102', 'core', 2, '1', 1],
        ['101', 'core', 2, '3', 1],
      ]);
    });
  });

  it('returns no more rows than the limit and still counts all the eagles', async () => {
    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);
      const result = await fetchBoardRows(query({ groupBy: ['TANGLE'] }), transaction, presets, 1);

      expect(result.total).toBe(2);
      expect(result.rows.map(({ id, n0 }) => [id, n0])).toEqual([['101', 2]]);
    });
  });

  it('executes every supported grouping and sort over a nonempty known fixture', async () => {
    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);
      for (const group of Object.values(GroupOption)) {
        for (const field of Object.values(SortOption)) {
          const result = await fetchBoardRows(
            query({ groupBy: [group], sort: { field, direction: 'ASC' } }),
            transaction,
            presets,
          );
          expect(result.total).toBe(2);
          expect(result.rows.map(({ id }) => id).sort()).toEqual(['101', '102']);
        }
      }
      expect(await fetchBoardCount(query(), transaction, presets)).toBe(2);
    });
  });

  it('orders the groups by key with the group of no value last, and keeps each group together', async () => {
    const expectedRows: [GroupOption, [id: string, groupKey: string | null, groupSize: number][]][] = [
      [
        'GROVE_RANK_FILTER',
        [
          ['102', '1', 1],
          ['101', '3', 1],
        ],
      ],
      [
        'TANGLE',
        [
          ['101', 'core', 2],
          ['102', 'core', 2],
        ],
      ],
      [
        'TANGLE_REASON',
        [
          ['101', '', 1],
          ['102', 'deep', 1],
        ],
      ],
      [
        'CLAN',
        [
          ['102', 'ambush', 1],
          ['101', 'meadow', 1],
        ],
      ],
      [
        'TETHER_STATUS',
        [
          ['101', null, 2],
          ['102', null, 2],
        ],
      ],
      [
        'HORNET',
        [
          ['101', 'Sting', 1],
          ['102', null, 1],
        ],
      ],
      [
        'OTTER_NAME',
        [
          ['101', 'River', 1],
          ['102', null, 1],
        ],
      ],
      [
        'HUNT_STATUS',
        [
          ['102', 'FULL', 1],
          ['101', 'NOT', 1],
        ],
      ],
      [
        'HAWK',
        [
          ['101', 'Hawk One', 1],
          ['102', 'Hawk One, Hawk Two', 1],
        ],
      ],
      [
        'WOLF',
        [
          ['101', 'Pack A', 1],
          ['102', 'Pack A, Pack B', 1],
        ],
      ],
      [
        'BOAR',
        [
          ['101', 'Boar One', 2],
          ['102', 'Boar One', 2],
        ],
      ],
    ];

    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);

      for (const [group, expected] of expectedRows) {
        const result = await fetchBoardRows(query({ groupBy: [group] }), transaction, presets);

        expect(
          result.rows.map(({ id, g0, n0 }) => [id, g0, n0]),
          group,
        ).toEqual(expected);
      }
    });
  });

  it('orders the eagles by the sort field in the given direction, with eagles of no value last', async () => {
    const expectedIds: [SortOption, ascending: string[], descending: string[]][] = [
      ['EAGLE_ID', ['101', '102'], ['102', '101']],
      ['GROVE_RANK', ['102', '101'], ['101', '102']],
      ['MOOSE_CODE', ['101', '102'], ['102', '101']],
      ['RESERVE_RANK', ['102', '101'], ['101', '102']],
      ['TRAIL_STEP', ['102', '101'], ['101', '102']],
      ['LATEST_EVENT_AT', ['101', '102'], ['101', '102']],
    ];

    await db.transaction(async (transaction) => {
      const presets = await fetchPresetSelection(undefined, transaction);
      const fetchIds = async (sort: BoardQuery['sort']) =>
        (await fetchBoardRows(query({ sort }), transaction, presets)).rows.map(({ id }) => id);

      for (const [field, ascending, descending] of expectedIds) {
        expect(await fetchIds({ field, direction: 'ASC' }), field).toEqual(ascending);
        expect(await fetchIds({ field, direction: 'DESC' }), field).toEqual(descending);
      }
    });
  });

  it('expands presets and reads filter options, bank eagle ids and planning names in one transaction', async () => {
    await db.transaction(async (transaction) => {
      const selection = { presetIds: ['p1'] };
      const presets = await fetchPresetSelection(selection.presetIds, transaction);
      const board = await fetchBoardRows(query({ selection }), transaction, presets);
      expect(board.rows.map(({ id }) => id)).toEqual(['103']);
      const [options] = await fetchRows<BoardFilterOptions>(
        transaction,
        buildFilterOptionsStatement({ wolfIds: ['701'] }, presets),
      );
      expect(options.wolves).toContainEqual({ id: '701', name: 'Pack A' });
      expect((await fetchEagleIdsBySelection(selection, transaction)).sort()).toEqual(['103']);
      expect(await fetchEaglePlanningNames('101', transaction)).toEqual({
        wolfNames: ['Pack A'],
        hawkNames: ['Hawk One'],
        campaignNames: [],
      });
    });
  });

  it('keeps entity and version SQL aligned and observes a badger content change', async () => {
    const before = await db.transaction(async (transaction) => {
      const [entity] = await fetchEaglesByIds(['101'], transaction);
      expect(entity.version).toBe((await fetchEagleVersions(['101'], transaction)).get('101'));
      expect(entity.pelt.stepAndRole).toEqual({ trailStepNumber: '2' });
      expect(entity.badgers).toHaveLength(2);
      return entity.version;
    });
    await db.raw(`UPDATE herd.badger SET pelt='{"part":"updated"}', "updatedAt"=now() WHERE id='bd1'`);
    const after = await db.transaction((transaction) => fetchEaglesByIds(['101'], transaction));
    expect(after[0].version).not.toBe(before);
  });
});
