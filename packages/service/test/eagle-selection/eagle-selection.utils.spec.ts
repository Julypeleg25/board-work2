import type { EagleSelection } from '@herd/models';
import { describe, expect, it } from 'vitest';
import { hasSelectedIds } from '../../src/eagle-selection/eagle-selection.utils';

describe('hasSelectedIds', () => {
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

    for (const selection of selections) expect(hasSelectedIds(selection)).toBe(true);
  });

  it('is false for an empty selection and for empty id lists', () => {
    expect(hasSelectedIds({})).toBe(false);
    expect(hasSelectedIds({ foxIds: [], eagleIds: [] })).toBe(false);
  });

  it('is false for a campaign id alone, which narrows a selection but does not make one', () => {
    expect(hasSelectedIds({ campaignId: 7 })).toBe(false);
  });
});
