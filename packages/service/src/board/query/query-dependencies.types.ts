import type { FLAT_FIELD } from './query-dependencies.constants';

export type FlatField = (typeof FLAT_FIELD)[keyof typeof FLAT_FIELD];

export type GroupFields = readonly [FlatField, ...FlatField[]];

export interface QueryDependencies {
  readonly flatFields: ReadonlySet<FlatField>;
  readonly selectedLabelKeys?: ReadonlySet<string>;
  readonly isFilterOptionsQuery: boolean;
}
