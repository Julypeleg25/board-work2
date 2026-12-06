import type { Selection } from '@herd/contract';
import { EMPTY_EXPANDED_PRESET_SELECTION } from './board-query.constants';
import type { ExpandedPresetSelection } from './board-query.types';
import { SELECTION_KEY_PREFIX, type SelectionKeyPrefix } from './selection-keys.constants';

export const toSelectionKey = (prefix: SelectionKeyPrefix, id: string): string => `${prefix}:${id}`;

/** The keys a recorded update must carry to affect a query with this selection (presets expanded). */
export const getSelectionDependencyKeys = (
  selection: Selection,
  expandedPresetSelection: ExpandedPresetSelection = EMPTY_EXPANDED_PRESET_SELECTION,
): string[] => {
  const selectionKeys = new Set<string>();

  const addKeys = (prefix: SelectionKeyPrefix, ids?: readonly string[]) => {
    for (const id of ids ?? []) selectionKeys.add(toSelectionKey(prefix, id));
  };

  addKeys(SELECTION_KEY_PREFIX.FOX, selection.foxIds);
  addKeys(SELECTION_KEY_PREFIX.FOX, expandedPresetSelection.foxIds);
  addKeys(SELECTION_KEY_PREFIX.OWL, selection.owlIds);
  addKeys(SELECTION_KEY_PREFIX.OWL, expandedPresetSelection.owlIds);
  addKeys(SELECTION_KEY_PREFIX.BOAR, selection.boarIds);
  addKeys(SELECTION_KEY_PREFIX.BOAR, expandedPresetSelection.boarIds);
  addKeys(SELECTION_KEY_PREFIX.WOLF, selection.wolfIds);
  addKeys(SELECTION_KEY_PREFIX.HAWK, selection.hawkIds);
  addKeys(SELECTION_KEY_PREFIX.ELEPHANT, selection.elephantIds);
  addKeys(SELECTION_KEY_PREFIX.EAGLE, selection.eagleIds);
  addKeys(SELECTION_KEY_PREFIX.PRESET, selection.presetIds);

  return [...selectionKeys];
};
