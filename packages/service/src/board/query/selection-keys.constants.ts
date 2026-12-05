/**
 * Prefixes of selection dependency keys, `<prefix>:<id>`. The SQL triggers write the same keys on recorded updates,
 * so these values are part of the stored format.
 */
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

/**
 * Written for table-wide direct source-row events (every otter change that filter options read, logged with
 * FILTER_OPTIONS impact only); only filter-options queries register it.
 */
export const ALL_DIRECT_SOURCE_ROWS_KEY = 'options:*';

/**
 * Written by `board.rebuild()` on a source-row event with entity-data impact: the entity data of any eagle may have
 * changed, so every subscribed entity's version is checked. No board query has this key.
 */
export const ALL_ENTITIES_KEY = 'entities:*';
