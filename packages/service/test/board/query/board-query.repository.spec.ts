import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/board/query/board-query.constants';
import { BoardQueryRepository } from '../../../src/board/query/board-query.repository';
import { buildBoardStatement, buildCountStatement } from '../../../src/board/query/board-query.sql';
import { FilterOptionsRepository } from '../../../src/board/filter-options/filter-options.repository';
import { buildFilterOptionsStatement } from '../../../src/board/filter-options/filter-options.sql';
import { createMockTransaction } from '../../helpers/mock-database';
import { createBoardQuery, createCountQuery } from '../../helpers/test-data';

describe('BoardQueryRepository', () => {
  it('runs the board statement and returns its single result row', async () => {
    const boardRows = { total: 1, rows: [{ id: 'e1' }] };
    const { raw, transaction } = createMockTransaction([boardRows]);
    const query = createBoardQuery();
    const statement = buildBoardStatement(query, EMPTY_EXPANDED_PRESET_SELECTION);

    await expect(
      new BoardQueryRepository().fetchBoardRows(query, transaction, EMPTY_EXPANDED_PRESET_SELECTION),
    ).resolves.toBe(boardRows);
    expect(raw).toHaveBeenCalledWith(statement.sql, statement.bindings);
  });

  it('runs the count statement and returns the total', async () => {
    const { raw, transaction } = createMockTransaction([{ total: 12 }]);
    const query = createCountQuery();
    const statement = buildCountStatement(query, EMPTY_EXPANDED_PRESET_SELECTION);

    await expect(
      new BoardQueryRepository().fetchBoardCount(query, transaction, EMPTY_EXPANDED_PRESET_SELECTION),
    ).resolves.toBe(12);
    expect(raw).toHaveBeenCalledWith(statement.sql, statement.bindings);
  });
});

describe('FilterOptionsRepository', () => {
  it('runs the filter-options statement and returns its single result row', async () => {
    const filterOptions = {
      otters: [],
      fangs: [],
      tangles: [],
      tangleReasons: [],
      wolves: [],
      hawks: [],
      boars: [],
    };
    const { raw, transaction } = createMockTransaction([filterOptions]);
    const query = createCountQuery();
    const statement = buildFilterOptionsStatement(query.selection, EMPTY_EXPANDED_PRESET_SELECTION);

    await expect(
      new FilterOptionsRepository().fetchFilterOptions(
        query.selection,
        transaction,
        EMPTY_EXPANDED_PRESET_SELECTION,
      ),
    ).resolves.toBe(filterOptions);
    expect(raw).toHaveBeenCalledWith(statement.sql, statement.bindings);
  });
});
