import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { normalizeSelection, stringifyWithSortedKeys, type Selection } from '@herd/contract';
import type { SharedBoardSelection } from './shared-board-selections.types';

@Injectable()
export class SharedBoardSelections {
  private readonly selectionsByHash = new Map<string, SharedBoardSelection>();

  get selectionCount(): number {
    return this.selectionsByHash.size;
  }

  getOrCreateSelection(selection: Selection): SharedBoardSelection {
    const normalizedSelection = normalizeSelection(selection);
    const selectionHash = createHash('sha256')
      .update(stringifyWithSortedKeys(normalizedSelection))
      .digest('base64url');

    return (
      this.selectionsByHash.get(selectionHash) ?? {
        selectionHash,
        selection: normalizedSelection,
        queryCount: 0,
      }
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
}
