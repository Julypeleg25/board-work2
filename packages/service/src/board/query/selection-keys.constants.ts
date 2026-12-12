export const SELECTION_KEY_PREFIX = {
  FOX: 'fox',
  OWL: 'owl',
  BOAR: 'boar',
  WOLF: 'wolf',
  HAWK: 'hawk',
  ELEPHANT: 'elephant',
  EAGLE: 'eagle',
  PRESET: 'preset',
} as const;

export type SelectionKeyPrefix = (typeof SELECTION_KEY_PREFIX)[keyof typeof SELECTION_KEY_PREFIX];

export const ALL_DIRECT_SOURCE_ROWS_KEY = 'options:*';

export const ALL_ENTITIES_KEY = 'entities:*';
