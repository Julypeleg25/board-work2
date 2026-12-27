import type { Selection } from '@herd/contract';
import { EMPTY_EXPANDED_PRESET_SELECTION } from './board-query.constants';
import type { ExpandedPresetSelection } from './board-query.types';
import { SELECTION_KEY_PREFIX } from './selection-keys.constants';
import type { SelectionKeyPrefix } from './selection-keys.types';

export const toSelectionKey = (prefix: SelectionKeyPrefix, id: string): string => `${prefix}:${id}`;

export const toSelectionKeys = (prefix: SelectionKeyPrefix, ids: readonly string[] = []): string[] =>
  ids.map((id) => toSelectionKey(prefix, id));

export const getSelectionDependencyKeys = (
  selection: Selection,
  expandedPresetSelection: ExpandedPresetSelection = EMPTY_EXPANDED_PRESET_SELECTION,
): string[] => [
  ...new Set([
    ...toSelectionKeys(SELECTION_KEY_PREFIX.FOX, selection.foxIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.FOX, expandedPresetSelection.foxIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.OWL, selection.owlIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.OWL, expandedPresetSelection.owlIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.BOAR, selection.boarIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.BOAR, expandedPresetSelection.boarIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.WOLF, selection.wolfIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.HAWK, selection.hawkIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.ELEPHANT, selection.elephantIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.EAGLE, selection.eagleIds),
    ...toSelectionKeys(SELECTION_KEY_PREFIX.PRESET, selection.presetIds),
  ]),
];
