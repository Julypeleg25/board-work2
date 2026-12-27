import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/board/query/board-query.constants';
import { FETCH_EAGLE_PLANNING_NAMES_SQL } from '../../../src/eagles/lookup/eagle-planning-names.queries';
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
      new EagleSearchRepository().fetchEagleIdsBySelection({ foxIds: ['f1'] }, transaction),
    ).resolves.toEqual(['101', '102']);
    expect(raw).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('eagle_id'), [['f1']]);
  });
});

describe('EaglePlanningNamesRepository', () => {
  it('returns the planning names of the given eagle', async () => {
    const planningNames = { wolfNames: ['Pack A'], hawkNames: ['Hawk One'], campaignNames: [] };
    const { raw, transaction } = createMockTransaction([planningNames]);

    await expect(
      new EaglePlanningNamesRepository().fetchEaglePlanningNames('101', transaction),
    ).resolves.toBe(planningNames);
    expect(raw).toHaveBeenCalledExactlyOnceWith(FETCH_EAGLE_PLANNING_NAMES_SQL, ['101']);
  });
});
