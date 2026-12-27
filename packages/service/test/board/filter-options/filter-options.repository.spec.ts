import { describe, expect, it } from 'vitest';
import { FilterOptionsRepository } from '../../../src/board/filter-options/filter-options.repository';
import { buildFilterOptionsStatement } from '../../../src/board/filter-options/filter-options.sql';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/board/query/board-query.constants';
import { createMockTransaction } from '../../helpers/mock-database';
import { createCountQuery, EMPTY_FILTER_OPTIONS } from '../../helpers/test-data';

describe('FilterOptionsRepository', () => {
  it('runs the filter-options statement and returns its single result row', async () => {
    const { raw, transaction } = createMockTransaction([EMPTY_FILTER_OPTIONS]);
    const query = createCountQuery();
    const statement = buildFilterOptionsStatement(query.selection, EMPTY_EXPANDED_PRESET_SELECTION);

    await expect(
      new FilterOptionsRepository().fetchFilterOptions(
        query.selection,
        transaction,
        EMPTY_EXPANDED_PRESET_SELECTION,
      ),
    ).resolves.toBe(EMPTY_FILTER_OPTIONS);
    expect(raw).toHaveBeenCalledWith(statement.sql, statement.bindings);
  });
});
