import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/eagle-selection/preset-selection.constants';
import {
  buildEagleIdsBySelectionStatement,
  fetchEagleIdsBySelection,
} from '../../../src/eagles/lookup/bank-eagle-ids.queries';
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

describe('fetchEagleIdsBySelection', () => {
  it('finds eagle ids by selection', async () => {
    const { raw, transaction } = createMockTransaction([{ id: '101' }, { id: '102' }]);

    await expect(fetchEagleIdsBySelection({ foxIds: ['f1'] }, transaction)).resolves.toEqual(['101', '102']);
    expect(raw).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('eagle_id'), [['f1']]);
  });
});
