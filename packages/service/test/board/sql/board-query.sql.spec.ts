import { GroupOption, SortDirection, SortOption } from '@herd/models';
import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/eagle-selection/preset-selection.constants';
import {
  buildBoardStatement,
  buildCountStatement,
  buildEagleSearchStatement,
} from '../../../src/board/sql/board-query.sql';
import { expectOneBindingPerPlaceholder } from '../../helpers/sql';
import { createBoardQuery, createCountQuery, TEST_BOARD_RESULT_LIMIT } from '../../helpers/test-data';

describe('buildCountStatement', () => {
  it('counts board rows that have a moose and match the selection and filters', () => {
    const statement = buildCountStatement(
      createCountQuery({ filters: { fang: ['bite'] } }),
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).toBe(
      `SELECT count(*)::int AS total FROM board.eagle_row eagle_row WHERE eagle_row.moose_id IS NOT NULL
   AND (eagle_row.fox_id = ANY(?::text[]))
   AND eagle_row.fang = ANY(?::text[])`,
    );
    expect(statement.bindings).toEqual([['fox-1'], ['bite']]);
  });

  it('counts nothing for an empty selection', () => {
    const statement = buildCountStatement(
      createCountQuery({ selection: {} }),
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).toContain('AND false');
    expect(statement.bindings).toEqual([]);
  });
});

describe('buildEagleSearchStatement', () => {
  it('selects the ids of the given eagles whose moose code contains the text, sorted by id', () => {
    const statement = buildEagleSearchStatement(
      createCountQuery({ selection: { eagleIds: ['101', '102'] }, filters: { mooseCodes: ['א_ב'] } }),
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).toBe(
      `SELECT eagle_row.eagle_id AS id FROM board.eagle_row eagle_row WHERE eagle_row.moose_id IS NOT NULL
   AND eagle_row.eagle_id = ANY(?::text[])
   AND (eagle_row.moose_code LIKE ?)
 ORDER BY eagle_row.eagle_id`,
    );
    expect(statement.bindings).toEqual([['101', '102'], '%א\\_ב%']);
  });

  it('selects every given eagle when there is no text', () => {
    const statement = buildEagleSearchStatement(
      createCountQuery({ selection: { eagleIds: ['101'] }, filters: { mooseCodes: [] } }),
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).not.toContain('LIKE');
    expect(statement.bindings).toEqual([['101']]);
  });

  it('selects nothing when no eagles are given', () => {
    const statement = buildEagleSearchStatement(
      createCountQuery({ selection: { eagleIds: [] }, filters: { mooseCodes: ['אב'] } }),
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).toContain('AND false');
  });
});

describe('buildBoardStatement', () => {
  it('returns the total and the sorted, limited eagle ids for an ungrouped board', () => {
    const statement = buildBoardStatement(
      createBoardQuery({ sort: { field: SortOption.MOOSE_CODE, direction: SortDirection.DESC } }),
      EMPTY_EXPANDED_PRESET_SELECTION,
      TEST_BOARD_RESULT_LIMIT,
    );

    expect(statement.sql).toContain(
      'SELECT eagle_row.eagle_id, eagle_row.moose_code FROM board.eagle_row eagle_row',
    );
    expect(statement.sql).toContain('(SELECT count(*) FROM matching_rows)::int AS total');
    expect(statement.sql).toContain('FROM matching_rows board_row');
    expect(statement.sql).toContain('ORDER BY board_row.moose_code DESC NULLS LAST, board_row.eagle_id ASC');
    expect(statement.sql).not.toContain('group_paths');
    expect(statement.bindings).toEqual([['fox-1'], TEST_BOARD_RESULT_LIMIT]);
    expectOneBindingPerPlaceholder(statement);
  });

  it('returns a group key and full group size per level, ordered by group path first', () => {
    const statement = buildBoardStatement(
      createBoardQuery({ groupBy: [GroupOption.FOX_NAME, GroupOption.FANG] }),
      EMPTY_EXPANDED_PRESET_SELECTION,
      TEST_BOARD_RESULT_LIMIT,
    );

    expect(statement.sql).toContain('eagle_row.fox_name AS g0, eagle_row.fang AS g1');
    expect(statement.sql).toContain('sum(leaf_row_count) OVER (PARTITION BY g0)::int AS n0');
    expect(statement.sql).toContain('leaf_row_count AS n1');
    expect(statement.sql).toContain(
      'SELECT board_row.eagle_id AS id, board_row.g0, group_path.n0, board_row.g1, group_path.n1',
    );
    expect(statement.sql).toContain('ORDER BY group_path.group_path_rank, board_row.eagle_id ASC');
    expectOneBindingPerPlaceholder(statement);
  });

  it('joins rows to their group path so that a missing value and an empty value stay different groups', () => {
    const statement = buildBoardStatement(
      createBoardQuery({ groupBy: [GroupOption.FANG] }),
      EMPTY_EXPANDED_PRESET_SELECTION,
      TEST_BOARD_RESULT_LIMIT,
    );

    expect(statement.sql).toContain(
      "coalesce(board_row.g0, '') = coalesce(group_path.g0, '') AND (board_row.g0 IS NULL) = (group_path.g0 IS NULL)",
    );
  });

  it('loads the names of selected wolves only when the board is grouped by wolf', () => {
    const selection = { wolfIds: ['w1', 'w2'] };
    const grouped = buildBoardStatement(
      createBoardQuery({ selection, groupBy: [GroupOption.WOLF] }),
      EMPTY_EXPANDED_PRESET_SELECTION,
      TEST_BOARD_RESULT_LIMIT,
    );
    const ungrouped = buildBoardStatement(
      createBoardQuery({ selection }),
      EMPTY_EXPANDED_PRESET_SELECTION,
      TEST_BOARD_RESULT_LIMIT,
    );

    expect(grouped.sql).toContain('selected_wolves AS MATERIALIZED');
    expect(grouped.sql).toContain('FROM herd.wolf source_row');
    expect(grouped.bindings).toEqual([['w1', 'w2'], ['w1', 'w2'], TEST_BOARD_RESULT_LIMIT]);
    expect(ungrouped.sql).not.toContain('selected_wolves');
    expectOneBindingPerPlaceholder(grouped);
  });

  it('binds values in the order their placeholders appear: conditions, label queries, group values, limit', () => {
    const statement = buildBoardStatement(
      createBoardQuery({
        selection: { foxIds: ['f1'], boarIds: ['b1'], hawkIds: ['h1'] },
        filters: { fang: ['bite'] },
        groupBy: [GroupOption.HAWK, GroupOption.BOAR],
      }),
      { foxIds: [], owlIds: [], boarIds: ['b2'] },
      TEST_BOARD_RESULT_LIMIT,
    );

    expect(statement.bindings).toEqual([
      ['f1'],
      ['b1', 'b2'],
      ['h1'],
      ['bite'],
      ['h1'],
      ['b1'],
      TEST_BOARD_RESULT_LIMIT,
    ]);
    expectOneBindingPerPlaceholder(statement);
  });
});
