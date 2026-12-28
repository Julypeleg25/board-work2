import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../src/eagle-selection/preset-selection.constants';
import { fetchPresetSelection } from '../../src/eagle-selection/preset-selection.queries';
import { createMockTransaction } from '../helpers/mock-database';

describe('fetchPresetSelection', () => {
  it('does not query the database when no preset is selected', async () => {
    const { raw, transaction } = createMockTransaction();

    await expect(fetchPresetSelection(undefined, transaction)).resolves.toBe(EMPTY_EXPANDED_PRESET_SELECTION);
    await expect(fetchPresetSelection([], transaction)).resolves.toBe(EMPTY_EXPANDED_PRESET_SELECTION);
    expect(raw).not.toHaveBeenCalled();
  });

  it('returns the foxes, owls and boars the selected presets expand to', async () => {
    const expandedPresetSelection = { foxIds: ['f1'], owlIds: ['o1'], boarIds: [] };
    const { raw, transaction } = createMockTransaction([expandedPresetSelection]);

    await expect(fetchPresetSelection(['p1', 'p2'], transaction)).resolves.toEqual(expandedPresetSelection);
    expect(raw).toHaveBeenCalledWith(expect.stringContaining('FROM herd.preset WHERE id = ANY(?::text[])'), [
      ['p1', 'p2'],
    ]);
  });
});
