import type { Selection } from '@herd/contract';

/** One distinct board selection, shared by every board, count and filter-options query that uses an equal selection. */
export interface SharedBoardSelection {
  /** SHA-256 of the normalized selection: its identity in shared-query keys. */
  readonly selectionHash: string;
  /**
   * Normalized and shared by every query built from it, so changing it would break its hash and keys. Its ID lists
   * are already read-only in `Selection`; `Readonly` also covers its fields. Not frozen at runtime.
   */
  readonly selection: Readonly<Selection>;
  /** Selection keys before preset expansion; a query's fetched keys replace them for that query only. */
  readonly initialDependencyKeys: readonly string[];
  /** Distinct shared queries using this selection; only `SharedBoardSelections` changes it. */
  queryCount: number;
}
