import type { FLAT_FIELD, LABEL_SOURCE_TABLE } from './query-dependencies.constants';

export type FlatField = (typeof FLAT_FIELD)[keyof typeof FLAT_FIELD];
export type LabelSourceTable = (typeof LABEL_SOURCE_TABLE)[keyof typeof LABEL_SOURCE_TABLE];

export interface QueryDependencies {
  readonly flatFields: ReadonlySet<FlatField>;
  readonly selectedLabelIdsBySourceTable?: ReadonlyMap<LabelSourceTable, ReadonlySet<string>>;
  readonly isFilterOptionsQuery: boolean;
}
