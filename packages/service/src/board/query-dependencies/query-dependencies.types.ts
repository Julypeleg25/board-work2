import type { EagleBoardRowColumn } from '../../eagle-board-row/eagle-board-row.types';

export type GroupFields = readonly [EagleBoardRowColumn, ...EagleBoardRowColumn[]];

export interface QueryDependencies {
  readonly eagleBoardRowColumns: ReadonlySet<EagleBoardRowColumn>;
  readonly selectedLabelKeys: ReadonlySet<string>;
  readonly isFilterOptionsQuery: boolean;
}
