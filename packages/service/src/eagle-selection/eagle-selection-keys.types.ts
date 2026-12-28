import type { EAGLE_SELECTION_KEY_PREFIX } from './eagle-selection-keys.constants';

export type EagleSelectionKeyPrefix =
  (typeof EAGLE_SELECTION_KEY_PREFIX)[keyof typeof EAGLE_SELECTION_KEY_PREFIX];
