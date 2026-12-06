import { normalizeSelection, type Selection } from '@herd/contract';
import type { SharedBoardSelection } from './shared-board-selections.types';
import { getSelectionHash } from './shared-board-selections.utils';

export class SharedBoardSelections {
  private readonly selectionsByHash = new Map<string, SharedBoardSelection>();

  get selectionCount(): number {
    return this.selectionsByHash.size;
  }

  getOrCreateSelection(selection: Selection): SharedBoardSelection {
    const normalizedSelection = normalizeSelection(selection);
    const selectionHash = getSelectionHash(normalizedSelection);

    return (
      this.selectionsByHash.get(selectionHash) ?? this.createSelection(normalizedSelection, selectionHash)
    );
  }

  addSelectionQuery(sharedSelection: SharedBoardSelection): void {
    sharedSelection.queryCount += 1;

    if (sharedSelection.queryCount === 1)
      this.selectionsByHash.set(sharedSelection.selectionHash, sharedSelection);
  }

  removeSelectionQuery(sharedSelection: SharedBoardSelection): void {
    sharedSelection.queryCount -= 1;

    if (!sharedSelection.queryCount) this.selectionsByHash.delete(sharedSelection.selectionHash);
  }

  private createSelection(selection: Selection, selectionHash: string): SharedBoardSelection {
    return { selectionHash, selection, queryCount: 0 };
  }
}
