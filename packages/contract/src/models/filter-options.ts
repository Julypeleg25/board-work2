import type { SelectionQuery } from './board-query';

export type FilterOptionsQuery = SelectionQuery;

export interface IdName {
  id: string;
  name: string | null;
}

export interface FilterOptions {
  readonly otters: readonly IdName[];
  readonly fangs: readonly string[];
  readonly tangles: readonly string[];
  readonly tangleReasons: readonly string[];
  readonly wolves: readonly IdName[];
  readonly hawks: readonly IdName[];
  readonly boars: readonly IdName[];
}
