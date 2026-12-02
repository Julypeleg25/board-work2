import type { SelectionQuery } from './board-query';

/**
 * Filter options depend on the board's herdEnvironment and selection only, not on its filters, grouping or sort, so every
 * board with the same selection shares one computation.
 */
export type FilterOptionsQuery = SelectionQuery;

export interface IdName {
  id: string;
  /** The source lists otters without a name too. */
  name: string | null;
}

/** The values a board's filter panel offers, drawn from the eagles the board selects. */
export interface FilterOptions {
  readonly otters: readonly IdName[];
  readonly fangs: readonly string[];
  readonly tangles: readonly string[];
  readonly tangleReasons: readonly string[];
  /** Selected wolves, plus the wolves that carry a selected hawk. */
  readonly wolves: readonly IdName[];
  readonly hawks: readonly IdName[];
  /** Selected boars, plus the boars of selected presets. */
  readonly boars: readonly IdName[];
}
