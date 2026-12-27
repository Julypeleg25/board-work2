import type { SELECTION_KEY_PREFIX } from './selection-keys.constants';

export type SelectionKeyPrefix = (typeof SELECTION_KEY_PREFIX)[keyof typeof SELECTION_KEY_PREFIX];
