import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardQuery, Filters, GroupOption, Selection, SortDirection, SortOption } from '@herd/contract';
import { BoardQueryReader } from '../src/board/query/board-query-reader';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { PresetExpander } from '../src/board-query/preset-expander';
import { FilterOptionsRepository } from '../src/board/filter-options/filter-options.repository';
import { Knex } from 'knex';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

/**
 * Runs the board SQL against PostgreSQL 14. Start the database with `npm run db:test:up`.
 * Connection: HERD_PG_URL, default postgres://postgres@127.0.0.1:55433/postgres.
 */
const db = createTestKnex();
const presets = new PresetExpander(db);
const createBoardQueryReader = () =>
  new BoardQueryReader(
    new BoardQueryRepository(db, presets),
    new FilterOptionsRepository(db, presets),
    presets,
  );
const inSnapshot = <T>(work: (trx: Knex.Transaction) => Promise<T>) =>
  db.transaction(work, { isolationLevel: 'repeatable read', readOnly: true });
const evaluator = {
  evaluate: (query: BoardQuery) =>
    inSnapshot((trx) => createBoardQueryReader().readBoardResult(query, trx)).then((r) => r.value),
  count: (query: BoardQuery) =>
    inSnapshot((trx) => createBoardQueryReader().readExactBoardCount(query, trx)).then((r) => r.value),
};

function board(
  selection: Selection,
  options: {
    filters?: Filters;
    groupBy?: GroupOption[];
    limit?: number;
    sort?: SortOption;
    direction?: SortDirection;
  } = {},
): BoardQuery {
  return {
    herdEnvironment: 'LOCAL',
    selection,
    filters: options.filters ?? {},
    groupBy: options.groupBy ?? [],
    sort: { field: options.sort ?? 'GROVE_RANK', direction: options.direction ?? 'ASC' },
    limit: options.limit ?? 5000,
  };
}

async function eagles(query: BoardQuery): Promise<{ total: number; ids: string[] }> {
  const result = await evaluator.evaluate(query);
  return { total: result.total, ids: result.eagleIds };
}

beforeAll(async () => {
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

describe('selection rule', () => {
  it.each<[string, Selection, string[]]>([
    ['preset family through foxes (eagles without a moose never appear)', { foxIds: ['301'] }, ['102', '101']],
    ['preset family through a preset', { presetIds: ['p1'] }, ['103']],
    ['preset family through owls', { owlIds: ['402'] }, ['103']],
    ['campaign family through wolves', { wolfIds: ['701'] }, ['102', '101']],
    ['campaign family through hawks', { hawkIds: ['802'] }, ['102', '105']],
    ['both families are OR-ed', { foxIds: ['302'], wolfIds: ['702'] }, ['102', '103', '105']],
    ['explicit eagle ids alone', { eagleIds: ['105', '104'] }, ['105']],
    ['elephants alone', { elephantIds: ['1001'] }, ['103', '101']],
    ['finder AND elephants', { foxIds: ['301'], elephantIds: ['1001'] }, ['101']],
    [
      'finder AND eagle ids AND elephants',
      { wolfIds: ['701', '702'], eagleIds: ['101', '102'], elephantIds: ['1001'] },
      ['101'],
    ],
    ['campaign narrows a finder', { wolfIds: ['701'], campaignId: 7 }, ['102']],
    ['zero matches', { foxIds: ['999999999999999'] }, []],
  ])('%s', async (_name, selection, expected) => {
    expect(await eagles(board(selection))).toEqual({ total: expected.length, ids: expected });
  });

  it('rejects empty source identifiers', async () => {
    await expect(eagles(board({ foxIds: [''] }))).rejects.toMatchObject({
      reason: 'invalid_identifier',
    });
  });

  it('returns an empty board for a campaign alone, without running SQL', async () => {
    expect(await eagles(board({ campaignId: 7 }))).toEqual({ total: 0, ids: [] });
  });
});

describe('ranking', () => {
  it('counts every match but lists only the first `limit`, ties broken by eagle id', async () => {
    const result = await evaluator.evaluate(board({ foxIds: ['302'], wolfIds: ['702'] }, { limit: 2 }));
    expect(result).toMatchObject({ total: 3, truncated: true, eagleIds: ['102', '103'] });
  });

  it('sorts by moose code descending with nulls last', async () => {
    expect(
      await eagles(board({ wolfIds: ['701', '702'] }, { sort: 'MOOSE_CODE', direction: 'DESC' })),
    ).toEqual({
      total: 3,
      ids: ['102', '101', '105'],
    });
  });
});

describe('filters (source semantics, P14)', () => {
  // foxes f1, f2 and wolf w2 select e1, e2, e3 and e5; by grove rank: e2 (1), e3 (1), e5 (2), e1 (3).
  const both = { foxIds: ['301', '302'], wolfIds: ['702'] };

  it.each<[string, Filters, string[]]>([
    ['enum values', { huntStatus: ['NOT'] }, ['103', '101']],
    ['enum: null keeps eagles without a value', { huntStatus: [null] }, ['105']],
    ['enum: values or null', { huntStatus: ['FULL', null] }, ['102', '105']],
    ['enum on another column', { approvalA: ['ok'] }, ['103']],
    ['grove rank options', { groveRankOptions: [2, 3] }, ['105', '101']],
    ['reserve rank', { reserveRank: [5] }, ['101']],
    ['with a policy', { policy: true }, ['101']],
    ['without a policy', { policy: false }, ['102', '103', '105']],
    ['carrying a hornet', { hornet: ['1101'] }, ['101']],
    ['latest event present', { latestEventAt: ['true'] }, ['101']],
    ['latest event absent', { latestEventAt: ['false'] }, ['102', '103', '105']],
    ['latest event between', { latestEventAt: ['2026-11-17T00:00:00Z', '2026-11-18T00:00:00Z'] }, ['101']],
    ['moose blocked', { isBlocked: ['BLOCKED'] }, ['105', '101']],
    ['moose not blocked', { isBlocked: ['NOT_BLOCKED'] }, ['102']],
    ['moose blocked state empty', { isBlocked: ['EMPTY'] }, ['103']],
    ['moose with a partner', { hasPartner: true }, ['105', '101']],
    ['clan substring', { clan: 'mea' }, ['101']],
    ['urgent together with a gated filter', { isTimeCritical: true, fang: ['bite', 'claw'] }, ['101']],
    ['wolf membership', { wolfFilter: ['702'] }, ['102', '105']],
    ['hawk membership (wolves carrying the hawk)', { hawkFilter: ['801'] }, ['102', '101']],
    ['boar membership', { boarFilter: ['502'] }, ['103']],
    [
      'polygon around the moose m1',
      {
        polygons: [
          [
            { x: 34.7, y: 32.0 },
            { x: 34.9, y: 32.0 },
            { x: 34.9, y: 32.2 },
          ],
        ],
      },
      ['105', '101'],
    ],
  ])('%s', async (_name, filters, expected) => {
    expect((await eagles(board(both, { filters }))).ids).toEqual(expected);
  });

  it('keeps time-critical-only input outside the source filter gate', async () => {
    expect(await eagles(board(both, { filters: { isTimeCritical: true } }))).toEqual(
      await eagles(board(both)),
    );
  });

  it('matches moose codes with the text as given: LIKE wildcards stay wildcards, as in the source', async () => {
    const codes = async (mooseCode: string[]) =>
      (await eagles(board({ wolfIds: ['701', '702'] }, { filters: { mooseCode } }))).ids;
    expect(await codes(['B-1'])).toEqual(['105', '101']);
    expect(await codes(['B_1'])).toEqual(['105', '101']); // '_' matches any one character
    expect(await codes(['50%'])).toEqual(['102']);
    expect(await codes(['ZZ', 'B-1'])).toEqual(['105', '101']); // any of the texts
  });
});

describe('sorting', () => {
  const both = { foxIds: ['301', '302'], wolfIds: ['702'] };

  it.each<[SortOption, SortDirection, string[]]>([
    ['EAGLE_ID', 'ASC', ['101', '102', '103', '105']],
    ['EAGLE_ID', 'DESC', ['105', '103', '102', '101']],
    ['TRAIL_STEP', 'ASC', ['103', '102', '101', '105']],
    ['RESERVE_RANK', 'DESC', ['101', '102', '103', '105']],
  ])('%s %s, nulls last, ties by eagle id', async (sort, direction, expected) => {
    expect((await eagles(board(both, { sort, direction }))).ids).toEqual(expected);
  });
});

describe('grouping', () => {
  it('restricts wolf groups to the selected wolves, as the source does', async () => {
    const result = await evaluator.evaluate(board({ wolfIds: ['701'] }, { groupBy: ['WOLF'] }));
    expect(result.rootGroupIds.map((id) => result.groups[id].key)).toEqual(['Pack A']);
    expect(result.groups[result.rootGroupIds[0]].eagleCount).toBe(2);
  });

  it('labels an eagle in several wolves with one ordered set when wolves were not selected', async () => {
    const result = await evaluator.evaluate(board({ hawkIds: ['801'] }, { groupBy: ['WOLF'] }));
    const byKey = Object.fromEntries(
      result.rootGroupIds.map((id) => [result.groups[id].key, result.groups[id].eagleIds]),
    );
    expect(byKey).toEqual({ 'Pack A': ['101'], 'Pack A, Pack B': ['102'] });
  });

  it('nests scalar groups and counts distinct eagles at every level', async () => {
    const result = await evaluator.evaluate(
      board({ foxIds: ['301', '302'] }, { groupBy: ['MOOSE_MEADOW', 'FOX_NAME'] }),
    );
    const north = result.groups[result.rootGroupIds[0]];
    expect(north).toMatchObject({ key: 'North', eagleCount: 2 });
    expect(north.childIds.map((id) => [result.groups[id].key, result.groups[id].eagleIds])).toEqual([
      ['Den One', ['101']],
      ['Den Two', ['103']],
    ]);
    expect(result.groups[result.rootGroupIds[1]]).toMatchObject({ key: 'South', eagleCount: 1 });
  });

  it('groups by grove rank and rejects unsupported HORNET_NAME', async () => {
    const both = { foxIds: ['301', '302'], wolfIds: ['702'] };
    const byRank = await evaluator.evaluate(board(both, { groupBy: ['GROVE_RANK_FILTER'] }));
    expect(byRank.rootGroupIds.map((id) => [byRank.groups[id].key, byRank.groups[id].eagleIds])).toEqual([
      ['1', ['102', '103']],
      ['2', ['105']],
      ['3', ['101']],
    ]);
    await expect(evaluator.evaluate(board(both, { groupBy: ['HORNET_NAME'] }))).rejects.toThrow(
      'source mapping is not established',
    );
  });

  it('groups by hornet and boar labels and collects missing values under null', async () => {
    const result = await evaluator.evaluate(board({ wolfIds: ['701', '702'] }, { groupBy: ['HORNET'] }));
    expect(result.rootGroupIds.map((id) => [result.groups[id].key, result.groups[id].eagleCount])).toEqual([
      ['Sting', 1],
      [null, 2],
    ]);
  });
});

describe('closed-board count', () => {
  it.each<[string, Selection, Filters]>([
    ['an preset and campaign union', { foxIds: ['301', '302'], wolfIds: ['702'] }, {}],
    ['a filtered selection', { foxIds: ['301', '302'], wolfIds: ['702'] }, { fang: ['sharp'] }],
    ['a restriction by eagle ids', { foxIds: ['301', '302'], eagleIds: ['101', '999'] }, {}],
    ['no selection', {}, {}],
  ])('equals the board total for %s, whatever the limit', async (_name, selection, filters) => {
    const full = await evaluator.evaluate(board(selection, { filters, limit: 1 }));
    expect(await evaluator.count(board(selection, { filters }))).toBe(full.total);
  });
});
