import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/board/query/board-query.constants';
import { EaglePlanningNamesRepository } from '../../../src/eagles/lookup/eagle-planning-names.repository';
import { buildEagleIdsBySelectionStatement } from '../../../src/eagles/lookup/eagle-search.queries';
import { EagleSearchRepository } from '../../../src/eagles/lookup/eagle-search.repository';
import { createMockTransaction } from '../../helpers/mock-database';
import { expectOneBindingPerPlaceholder } from '../../helpers/sql';

describe('buildEagleIdsBySelectionStatement', () => {
  it('selects eagle ids by the selection, with every id list passed as a binding', () => {
    const statement = buildEagleIdsBySelectionStatement(
      { foxIds: ['f1'], elephantIds: ['el1'] },
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).toContain('eagle_id');
    expect(statement.bindings).toEqual([['f1'], ['el1']]);
    expectOneBindingPerPlaceholder(statement);
  });
});

describe('EagleSearchRepository', () => {
  it('finds eagle ids by selection', async () => {
    const { raw, transaction } = createMockTransaction([{ id: '101' }, { id: '102' }]);

    await expect(
      new EagleSearchRepository().findEagleIdsBySelection({ foxIds: ['f1'] }, transaction),
    ).resolves.toEqual(['101', '102']);
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('searches the given eagles for a moose code, with the search text passed as a binding', async () => {
    const { raw, transaction } = createMockTransaction([{ id: '102' }]);

    await expect(
      new EagleSearchRepository().findEagleIdsByMooseCode(['101', '102'], "A%'1", transaction),
    ).resolves.toEqual(['102']);
    expect(raw.mock.calls[0][0]).not.toContain("A%'1");
    expect(raw.mock.calls[0][1]).toEqual([['101', '102'], "A%'1"]);
  });
});

describe('EaglePlanningNamesRepository', () => {
  it('queries the planning names of the given eagle', async () => {
    const { raw, transaction } = createMockTransaction([{}]);

    await new EaglePlanningNamesRepository().fetchEaglePlanningNames('101', transaction);

    expect(raw).toHaveBeenCalledTimes(1);
    expect(raw.mock.calls[0][1]).toEqual(['101']);
  });
});
