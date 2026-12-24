import { describe, expect, it } from 'vitest';
import { SharedBoardSelections } from '../../../src/board/shared-queries/shared-board-selections';

describe('SharedBoardSelections', () => {
  it('gives equal selections the same hash regardless of id order, duplicates and empty lists', () => {
    const selections = new SharedBoardSelections();
    const first = selections.getOrCreateSelection({ foxIds: ['f2', 'f1'], wolfIds: [] });
    const second = selections.getOrCreateSelection({ foxIds: ['f1', 'f2', 'f1'] });

    expect(first.selectionHash).toBe(second.selectionHash);
    expect(first.selection).toEqual({ foxIds: ['f1', 'f2'] });
  });

  it('gives different selections different hashes', () => {
    const selections = new SharedBoardSelections();

    expect(selections.getOrCreateSelection({ foxIds: ['f1'] }).selectionHash).not.toBe(
      selections.getOrCreateSelection({ owlIds: ['f1'] }).selectionHash,
    );
  });

  it('retains a selection only while a query uses it, and shares the same object between queries', () => {
    const selections = new SharedBoardSelections();
    const sharedSelection = selections.getOrCreateSelection({ foxIds: ['f1'] });

    expect(selections.selectionCount).toBe(0);

    selections.addSelectionQuery(sharedSelection);
    selections.addSelectionQuery(selections.getOrCreateSelection({ foxIds: ['f1'] }));

    expect(selections.selectionCount).toBe(1);
    expect(selections.getOrCreateSelection({ foxIds: ['f1'] })).toBe(sharedSelection);
    expect(sharedSelection.queryCount).toBe(2);

    selections.removeSelectionQuery(sharedSelection);
    expect(selections.selectionCount).toBe(1);

    selections.removeSelectionQuery(sharedSelection);
    expect(selections.selectionCount).toBe(0);
    expect(selections.getOrCreateSelection({ foxIds: ['f1'] })).not.toBe(sharedSelection);
  });
});
