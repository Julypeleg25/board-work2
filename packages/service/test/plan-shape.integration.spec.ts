import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardQuery, Filters, Selection } from '@herd/contract';
import { Knex } from 'knex';
import { buildBoardStatement, buildSelectedRowsStatement, FlatStatement } from '../src/board-query/flat-sql';
import { NO_PRESETS } from '../src/registry/selection-keys';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

/**
 * Plan shape of the flat statements. The fixture is tiny, so sequential scans are disabled for the check.
 * - Neither the board statement nor the selected-rows statement of the filter options (no site condition, source
 *   semantics) may scan the flat table sequentially. With partial selection indexes the options statement fell back
 *   to a parallel scan of the whole table on the lab data (06-SQL-AND-INDEX-PLANS).
 * - WHICH index is chosen is not asserted here: on five rows any index is cheapest. Index choice is verified on the
 *   lab database with tools/sql/explain-matrix.mjs.
 */
const db = createTestKnex();

const query = (selection: Selection, filters: Filters = {}): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection,
  filters,
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 500,
});

async function plan(board: BoardQuery): Promise<string> {
  return explain(buildBoardStatement(board, NO_PRESETS));
}

/** The rows the filter options read: the selection only, no site or scalar condition. */
async function optionsPlan(selection: Selection): Promise<string> {
  return explain(buildSelectedRowsStatement(selection, NO_PRESETS, ['otter_id']));
}

async function explain(statement: FlatStatement): Promise<string> {
  return db.transaction(async (trx: Knex.Transaction) => {
    await trx.raw('SET LOCAL enable_seqscan = off');
    const result = await trx.raw<{ rows: { 'QUERY PLAN': string }[] }>(
      `EXPLAIN ${statement.sql}`,
      statement.bindings as Knex.RawBinding[],
    );
    return result.rows.map((row) => row['QUERY PLAN']).join('\n');
  });
}

beforeAll(async () => {
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

describe('flat statement plan shape', () => {
  it.each<[string, Selection]>([
    ['foxes', { foxIds: [ID.f1, ID.f2] }],
    ['owls and boars', { owlIds: [ID.o1], boarIds: [ID.b2] }],
    ['wolves and hawks', { wolfIds: [ID.w1], hawkIds: [ID.k2] }],
    ['elephants', { elephantIds: [ID.el1] }],
  ])('reads %s through an index, for the board and for the filter options', async (_name, selection) => {
    expect(await plan(query(selection))).not.toContain('Seq Scan on eagle_row');
    expect(await optionsPlan(selection)).not.toContain('Seq Scan on eagle_row');
  });

  it('filters hornets with the overlap operator, which the GIN index serves', async () => {
    const statement = buildBoardStatement(query({ foxIds: [ID.f1] }, { hornet: [ID.h1] }), NO_PRESETS);
    expect(statement.sql).toContain('eagle_row.hornet_ids && ?::text[]');
    const text = await plan(query({ foxIds: [ID.f1] }, { hornet: [ID.h1] }));
    expect(text).not.toContain('Seq Scan on eagle_row');
  });

  it('reads only the columns the statement needs from the flat row', () => {
    const statement = buildBoardStatement(query({ foxIds: [ID.f1] }), NO_PRESETS);
    expect(statement.sql).toContain('SELECT eagle_row.eagle_id FROM board.eagle_row eagle_row');
    const grouped = buildBoardStatement(
      { ...query({ foxIds: [ID.f1] }), groupBy: ['WOLF', 'FOX_NAME'] },
      NO_PRESETS,
    );
    expect(grouped.sql).toContain('eagle_row.wolf_names');
    expect(grouped.sql).toContain('eagle_row.fox_name');
    expect(grouped.sql).not.toContain('eagle_row.hawk_names');
  });
});
