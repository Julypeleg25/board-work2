import { describe, expect, it } from 'vitest';
import { normalizeEagleSelection } from '../../src/index';

describe('normalizeEagleSelection', () => {
  it('sorts each id list and removes duplicate ids', () => {
    expect(normalizeEagleSelection({ foxIds: ['f2', 'f1', 'f2'], wolfIds: ['w1'] })).toEqual({
      foxIds: ['f1', 'f2'],
      wolfIds: ['w1'],
    });
  });

  it('removes empty id lists and keeps the campaign id, including zero', () => {
    expect(normalizeEagleSelection({ foxIds: [], campaignId: 0 })).toEqual({ campaignId: 0 });
  });

  it('does not change the given selection', () => {
    const selection = { foxIds: ['f2', 'f1'] };

    normalizeEagleSelection(selection);

    expect(selection).toEqual({ foxIds: ['f2', 'f1'] });
  });
});
