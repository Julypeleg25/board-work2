import { normalizeSelection, type Selection } from '@herd/contract';
import { getSelectionDependencyKeys } from '../query/selection-keys.utils';
import type { SharedBoardSelection } from './shared-board-selections.types';
import { getSelectionHash } from './shared-board-selections.utils';

/**
 * The board selections of this service process: the items users picked (foxes, owls, boars, presets, wolves, hawks,
 * eagles, elephants, campaign) that decide which eagles a board, its count and its filter options cover.
 *
 * Each distinct selection is kept once, however many queries use it. A selection is stored only while at least one
 * shared board, count or filter-options query uses it; each query is added once when created and removed once when
 * disposed. Getting a selection and adding its query happen synchronously within one query creation.
 */
export class SharedBoardSelections {
  private readonly selectionsByHash = new Map<string, SharedBoardSelection>();

  /** Metrics only: stored distinct selections. */
  get selectionCount(): number {
    return this.selectionsByHash.size;
  }

  /** The stored equal selection, or a new unstored one that is stored once a query using it is added. */
  getOrCreateSelection(selection: Selection): SharedBoardSelection {
    const normalizedSelection = normalizeSelection(selection);
    const selectionHash = getSelectionHash(normalizedSelection);

    return (
      this.selectionsByHash.get(selectionHash) ?? this.createSelection(normalizedSelection, selectionHash)
    );
  }

  /** Records a newly created shared query using the selection, storing the selection for its first query. */
  addSelectionQuery(sharedSelection: SharedBoardSelection): void {
    sharedSelection.queryCount += 1;

    if (sharedSelection.queryCount === 1)
      this.selectionsByHash.set(sharedSelection.selectionHash, sharedSelection);
  }

  /** Records a disposed shared query, removing the selection with its last query. */
  removeSelectionQuery(sharedSelection: SharedBoardSelection): void {
    sharedSelection.queryCount -= 1;

    if (!sharedSelection.queryCount) this.selectionsByHash.delete(sharedSelection.selectionHash);
  }

  private createSelection(selection: Selection, selectionHash: string): SharedBoardSelection {
    return {
      selectionHash,
      selection,
      initialDependencyKeys: getSelectionDependencyKeys(selection),
      queryCount: 0,
    };
  }
}
