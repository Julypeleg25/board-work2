// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { eyeForNewcomer, initialMapVisibilityState, MapActions, mapVisibilityFeature, MapVisibilityState } from '../src';

/** The latest explicit action wins (D15): the rule at the level of one eagle entering folders. */
const state = (extra: Partial<MapVisibilityState>): MapVisibilityState => ({ ...initialMapVisibilityState, ...extra });

describe('eyeForNewcomer', () => {
  it('has no opinion when no action applies (the eye stays as it is)', () => {
    expect(eyeForNewcomer('e1', ['b1/A'], state({}))).toBeUndefined();
  });

  it('takes the newest of several folder policies the eagle enters at once', () => {
    const s = state({ showChildren: { 'b1/A': true, 'b2/B': false }, folderSeq: { 'b1/A': 3, 'b2/B': 5 }, seq: 5 });
    expect(eyeForNewcomer('e1', ['b1/A', 'b2/B'], s)).toBe(false);
  });

  it('ignores the policy of a folder the eagle does not enter', () => {
    const s = state({ showChildren: { 'b9/Z': true }, folderSeq: { 'b9/Z': 9 }, seq: 9 });
    expect(eyeForNewcomer('e1', ['b1/A'], s)).toBeUndefined();
  });

  it('lets a newer show-all outrank an older eagle action, and a newer eagle action outrank show-all', () => {
    expect(eyeForNewcomer('e1', [], state({ eagleActions: { e1: { show: false, seq: 1 } }, allAction: { show: true, seq: 2 }, seq: 2 }))).toBe(true);
    expect(eyeForNewcomer('e1', [], state({ eagleActions: { e1: { show: false, seq: 3 } }, allAction: { show: true, seq: 2 }, seq: 3 }))).toBe(false);
  });

  it('numbers actions in the order the reducer receives them', () => {
    const reducer = mapVisibilityFeature.reducer;
    let s = reducer(initialMapVisibilityState, MapActions.folderToggled({ eagleIds: [], folderIds: ['b1/A'], show: true }));
    s = reducer(s, MapActions.eaglesToggled({ eagleIds: ['e1'], show: false }));
    expect(s.seq).toBe(2);
    expect(eyeForNewcomer('e1', ['b1/A'], s)).toBe(false); // the eagle action is newer
    s = reducer(s, MapActions.folderToggled({ eagleIds: [], folderIds: ['b1/A'], show: true }));
    expect(eyeForNewcomer('e1', ['b1/A'], s)).toBe(true); // the folder was opened again after
  });
});
