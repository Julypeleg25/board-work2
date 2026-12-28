import type { EagleSelection } from '@herd/models';
import { EMPTY_EXPANDED_PRESET_SELECTION } from './preset-selection.constants';
import type { ExpandedPresetSelection } from './preset-selection.types';
import { ALL_FILTER_OPTIONS_KEY, EAGLE_SELECTION_KEY_PREFIX } from './eagle-selection-keys.constants';
import type { EagleSelectionKeyPrefix } from './eagle-selection-keys.types';
import { hasEagleSelectionFields } from './eagle-selection.utils';

export const toEagleSelectionKeys = (
  prefix: EagleSelectionKeyPrefix,
  ids: readonly string[] = [],
): string[] => ids.map((id) => `${prefix}:${id}`);

export const getEagleSelectionDependencyKeys = (
  selection: EagleSelection,
  expandedPresetSelection: ExpandedPresetSelection = EMPTY_EXPANDED_PRESET_SELECTION,
): string[] => [
  ...new Set([
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.FOX, selection.foxIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.FOX, expandedPresetSelection.foxIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.OWL, selection.owlIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.OWL, expandedPresetSelection.owlIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.BOAR, selection.boarIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.BOAR, expandedPresetSelection.boarIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.WOLF, selection.wolfIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.HAWK, selection.hawkIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.ELEPHANT, selection.elephantIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.EAGLE, selection.eagleIds),
    ...toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.PRESET, selection.presetIds),
  ]),
];

export const getFilterOptionsDependencyKeys = (
  selection: EagleSelection,
  expandedPresetSelection?: ExpandedPresetSelection,
): string[] => {
  const selectionKeys = getEagleSelectionDependencyKeys(selection, expandedPresetSelection);

  return hasEagleSelectionFields(selection) ? [...selectionKeys, ALL_FILTER_OPTIONS_KEY] : selectionKeys;
};
