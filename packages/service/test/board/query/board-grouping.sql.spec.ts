import { GroupOption, SortDirection, SortOption } from '@herd/contract';
import { describe, expect, it } from 'vitest';
import { buildEagleSortSql, buildGroupValueSql } from '../../../src/board/query/board-grouping.sql';
import { SqlParameterBinder } from '../../../src/database/sql-parameters';

describe('buildEagleSortSql', () => {
  it('sorts by eagle id alone', () => {
    expect(buildEagleSortSql({ field: SortOption.EAGLE_ID, direction: SortDirection.DESC })).toBe(
      'board_row.eagle_id DESC',
    );
  });

  it('sorts any other field with missing values last and the eagle id as a stable tie-breaker', () => {
    expect(buildEagleSortSql({ field: SortOption.MOOSE_CODE, direction: SortDirection.ASC })).toBe(
      'board_row.moose_code ASC NULLS LAST, board_row.eagle_id ASC',
    );
    expect(buildEagleSortSql({ field: SortOption.TRAIL_STEP, direction: SortDirection.DESC })).toBe(
      'board_row.trail_step_number DESC NULLS LAST, board_row.eagle_id ASC',
    );
  });
});

describe('buildGroupValueSql', () => {
  const build = (option: GroupOption, selection = {}) => {
    const sql = new SqlParameterBinder();

    return { groupValueSql: buildGroupValueSql(option, selection, sql), bindings: sql.bindings };
  };

  it('groups a plain column by its value', () => {
    expect(build(GroupOption.FANG).groupValueSql).toBe('eagle_row.fang');
  });

  it('groups the numeric grove rank as text, like every other group key', () => {
    expect(build(GroupOption.GROVE_RANK_FILTER).groupValueSql).toBe('eagle_row.grove_rank::text');
  });

  it('groups name lists as one combined name and treats an empty list as no value', () => {
    expect(build(GroupOption.HORNET).groupValueSql).toBe(
      "NULLIF(array_to_string(eagle_row.hornet_trumpets, ', '), '')",
    );
    expect(build(GroupOption.WOLF).groupValueSql).toBe(
      "NULLIF(array_to_string(eagle_row.wolf_names, ', '), '')",
    );
  });

  it('groups by the selected wolves and hawks only, when specific ones are selected', () => {
    const wolves = build(GroupOption.WOLF, { wolfIds: ['w1'] }).groupValueSql;
    const hawks = build(GroupOption.HAWK, { hawkIds: ['h1'] }).groupValueSql;

    expect(wolves).toContain('unnest(eagle_row.wolf_ids)');
    expect(wolves).toContain('JOIN selected_wolves selected_label');
    expect(hawks).toContain('unnest(eagle_row.hawk_ids)');
    expect(hawks).toContain('JOIN selected_hawks selected_label');
  });

  it('groups by boar name, limited to the selected boars when specific ones are selected', () => {
    expect(build(GroupOption.BOAR)).toEqual({
      groupValueSql: "NULLIF(eagle_row.boar_name, '')",
      bindings: [],
    });
    expect(build(GroupOption.BOAR, { boarIds: ['b1'] })).toEqual({
      groupValueSql:
        "CASE WHEN eagle_row.fox_boar_id = ANY(?::text[]) THEN NULLIF(eagle_row.boar_name, '') END",
      bindings: [['b1']],
    });
  });
});
