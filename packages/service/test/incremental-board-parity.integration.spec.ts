import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { GroupOption, SortOption, type BoardQuery, type Filters, type Selection } from '@herd/contract';
import { IncrementalBoardState } from '../src/board/incremental/incremental-board-state';
import { MAX_BOARD_ITEMS } from '../src/board/query/board-query.constants';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import type { BoardMemberRow } from '../src/board/query/board-query.types';
import { fetchPresetSelection } from '../src/board/query/preset-selection';
import { buildBoardTree } from '../src/board/query/tree-assembler';
import { createDatabasePool } from '../src/database/database-pool.factory';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

/**
 * Incremental board maintenance against the full board statement as the oracle, inside one snapshot. Nothing is
 * written: the in-memory membership is damaged (members dropped, or re-added with a wrong group path and sort
 * value) and then repaired by the delta read of those eagles, as a change to them would be.
 *
 * Always runs on the fixture database. With HERD_PARITY_PG_URL and HERD_PARITY_CATALOG (a load-test board catalog)
 * it also runs on a large database, read-only: HERD_PARITY_BOARDS boards (default 60).
 */
const repository = new BoardQueryRepository();
const ALL_GROUPS = Object.values(GroupOption);
const ALL_SORTS = Object.values(SortOption);
const FILTERS: Filters[] = [
  {},
  {},
  {},
  { huntStatus: ['NOT', 'ACTIVE'] },
  { fang: ['F1', 'F2', 'F3', 'F4'] },
  { groveRankOptions: [1, 2, 3, 4, 5] },
  { clan: 'a' },
  { policy: false },
];

const createRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let bits = seed;
  bits = Math.imul(bits ^ (bits >>> 15), bits | 1);
  bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);

  return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
};

const pick = <Item>(items: readonly Item[], random: () => number): Item =>
  items[Math.floor(random() * items.length)];

const buildQuery = (selection: Selection, random: () => number): BoardQuery => {
  const groupRoll = random();
  const groupBy = groupRoll < 0.3 ? [] : [pick(ALL_GROUPS, random)];

  if (groupRoll > 0.75) {
    const second = pick(ALL_GROUPS, random);
    if (second !== groupBy[0]) groupBy.push(second);
  }

  return {
    herdEnvironment: 'LOCAL',
    selection,
    filters: pick(FILTERS, random),
    groupBy,
    sort: { field: pick(ALL_SORTS, random), direction: random() < 0.5 ? 'ASC' : 'DESC' },
  };
};

/** Full read equals the statement; a damaged membership repaired by the delta read equals it again. */
const checkBoard = async (db: Knex, query: BoardQuery, random: () => number): Promise<number> =>
  db.transaction(
    async (transaction) => {
      const expandedPresetSelection = await fetchPresetSelection(query.selection.presetIds, transaction);
      const expected = buildBoardTree({
        ...(await repository.fetchBoardRows(query, transaction, expandedPresetSelection)),
        groupBy: query.groupBy,
        limit: MAX_BOARD_ITEMS,
      });
      const members = await repository.fetchBoardMembers(query, transaction, expandedPresetSelection);
      const state = new IncrementalBoardState(query.groupBy, query.sort);
      state.replaceAll(members);
      expect(state.buildResult(MAX_BOARD_ITEMS)).toEqual(expected);

      const damaged = members.filter(() => random() < Math.min(1, 400 / members.length));
      const dropped = damaged.filter(() => random() < 0.5).map((member) => member[0]);
      const misplaced = damaged
        .filter((member) => !dropped.includes(member[0]))
        .map((member): BoardMemberRow => [
          member[0],
          typeof member[1] === 'number' ? member[1] + 7 : member[1] === null ? null : `${member[1]}~`,
          ...query.groupBy.map((_option, depth) => (random() < 0.5 ? null : `wrong ${depth} ${random()}`)),
        ]);
      // Eagles outside the board: the delta read must not add them.
      const { rows: outsiders } = await transaction.raw<{ rows: { eagle_id: string }[] }>(
        `SELECT eagle_id FROM board.eagle_row TABLESAMPLE SYSTEM (1) LIMIT 50`,
      );
      const changedIds = [
        ...new Set([...damaged.map((member) => member[0]), ...outsiders.map((row) => row.eagle_id)]),
      ];
      state.applyChanges(dropped, []);
      state.applyChanges(
        misplaced.map((member) => member[0]),
        misplaced,
      );
      // On a large grouped board the damage is visible; a tiny board may happen to read the same.
      if (dropped.length) expect(state.memberCount).toBeLessThan(expected.total);

      state.applyChanges(
        changedIds,
        await repository.fetchBoardMembers(query, transaction, expandedPresetSelection, changedIds),
      );
      expect(state.buildResult(MAX_BOARD_ITEMS)).toEqual(expected);
      expect(state.memberCount).toBe(expected.total);

      return members.length;
    },
    { isolationLevel: 'repeatable read', readOnly: true },
  );

describe('incremental board maintenance matches the board statement', () => {
  const db = createTestKnex();
  beforeAll(() => loadHerdFixture(db));
  afterAll(() => db.destroy());

  it('on the fixture, for every grouping and sort', async () => {
    const random = createRandom(11);
    const selections: Selection[] = [{ foxIds: ['301'] }, { foxIds: ['301', '302'] }];

    for (const selection of selections) {
      for (const group of [undefined, ...ALL_GROUPS]) {
        for (const field of ALL_SORTS) {
          await checkBoard(
            db,
            {
              herdEnvironment: 'LOCAL',
              selection,
              filters: {},
              groupBy: group ? [group] : [],
              sort: { field, direction: random() < 0.5 ? 'ASC' : 'DESC' },
            },
            random,
          );
        }
      }
    }
  });
});

describe.skipIf(!process.env.HERD_PARITY_PG_URL || !process.env.HERD_PARITY_CATALOG)(
  'incremental board maintenance matches the board statement on a large database',
  () => {
    let db: Knex;
    beforeAll(() => {
      db = createDatabasePool({
        url: process.env.HERD_PARITY_PG_URL!,
        maxConnections: 2,
        acquireTimeoutMs: 5000,
        statementTimeoutMs: 120_000,
        applicationName: 'herd-incremental-board-parity',
      });
    });
    afterAll(() => db?.destroy());

    it('for load-test boards with mixed grouping, sort and filters', { timeout: 1_800_000 }, async () => {
      const catalog = JSON.parse(readFileSync(process.env.HERD_PARITY_CATALOG!, 'utf8'));
      const selectionKeys = [
        'foxIds',
        'owlIds',
        'boarIds',
        'presetIds',
        'wolfIds',
        'hawkIds',
        'eagleIds',
        'elephantIds',
      ];
      const pool: { selection: Selection }[] = catalog.boards.map(
        (board: { input: Record<string, string[]> }) => ({
          selection: Object.fromEntries(
            selectionKeys.filter((key) => board.input[key]?.length).map((key) => [key, board.input[key]]),
          ),
        }),
      );
      const random = createRandom(23);
      const boards = Number(process.env.HERD_PARITY_BOARDS ?? 60);
      let members = 0;

      for (let board = 0; board < boards; board += 1) {
        members += await checkBoard(db, buildQuery(pick(pool, random).selection, random), random);
      }

      console.log(`parity held for ${boards} boards, ${members} members in total`);
      expect(members).toBeGreaterThan(0);
    });
  },
);
