import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/eagle-selection/preset-selection.constants';
import { buildEagleIdsBySelectionStatement } from '../../../src/eagles/lookup/bank-eagle-ids.queries';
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
