import type { FLAT_FIELD, LABEL_SOURCE_TABLE } from './query-dependencies.constants';

export type FlatField = (typeof FLAT_FIELD)[keyof typeof FLAT_FIELD];
export type LabelSourceTable = (typeof LABEL_SOURCE_TABLE)[keyof typeof LABEL_SOURCE_TABLE];

/** What a board, count or filter-options query reads, so a recorded update that touches none of it can be skipped. */
export interface QueryDependencies {
  readonly flatFields: ReadonlySet<FlatField>;
  /** Only for boards grouped by selected wolves/hawks, which read those rows' names directly: their IDs by source table. */
  readonly selectedLabelIdsBySourceTable?: ReadonlyMap<LabelSourceTable, ReadonlySet<string>>;
  /**
   * Filter options list wolf, hawk, boar and otter rows directly from the source tables, so only they follow the
   * FILTER_OPTIONS events of those rows.
   */
  readonly isFilterOptionsQuery: boolean;
}
