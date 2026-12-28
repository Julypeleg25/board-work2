import type { EagleSelection } from '@herd/models';
import { describe, expect, it } from 'vitest';
import { hasEagleSelectionFields } from '../../src/eagle-selection/eagle-selection.utils';

describe('hasEagleSelectionFields', () => {
  it('is true when any id list has an id', () => {
    const selections: EagleSelection[] = [
      { foxIds: ['1'] },
      { owlIds: ['1'] },
      { boarIds: ['1'] },
      { presetIds: ['1'] },
      { wolfIds: ['1'] },
      { hawkIds: ['1'] },
      { eagleIds: ['1'] },
      { elephantIds: ['1'] },
    ];

    for (const selection of selections) expect(hasEagleSelectionFields(selection)).toBe(true);
  });

  it('is false for an empty selection and for empty id lists', () => {
    expect(hasEagleSelectionFields({})).toBe(false);
    expect(hasEagleSelectionFields({ foxIds: [], eagleIds: [] })).toBe(false);
  });

  it('is false for a campaign id alone, which narrows a selection but does not make one', () => {
    expect(hasEagleSelectionFields({ campaignId: 7 })).toBe(false);
  });
});
