import { describe, expect, it } from 'vitest';
import type { EagleSelection } from '@herd/models';
import { normalizeEagleSelectionQuery } from '../../src/index';

const normalizeSelection = (selection: EagleSelection): EagleSelection =>
  normalizeEagleSelectionQuery({ herdEnvironment: 'LOCAL', selection }).selection;

describe('normalizeEagleSelectionQuery', () => {
  it('keeps the herd environment', () => {
    expect(normalizeEagleSelectionQuery({ herdEnvironment: 'LOCAL', selection: {} }).herdEnvironment).toBe(
      'LOCAL',
    );
  });

  it('sorts each id list and removes duplicate ids', () => {
    expect(normalizeSelection({ foxIds: ['f2', 'f1', 'f2'], wolfIds: ['w1'] })).toEqual({
      foxIds: ['f1', 'f2'],
      wolfIds: ['w1'],
    });
  });

  it('removes empty id lists and keeps the campaign id, including zero', () => {
    expect(normalizeSelection({ foxIds: [], campaignId: 0 })).toEqual({ campaignId: 0 });
  });

  it('does not change the given selection', () => {
    const selection = { foxIds: ['f2', 'f1'] };

    normalizeSelection(selection);

    expect(selection).toEqual({ foxIds: ['f2', 'f1'] });
  });
});
