import { describe, expect, it } from 'vitest';
import { toSortedUniqueList } from '../../src/common/sorted-list.utils';

describe('toSortedUniqueList', () => {
  it('sorts the items and removes duplicates', () => {
    expect(toSortedUniqueList(['b', 'a', 'b'])).toEqual(['a', 'b']);
  });

  it('puts null first', () => {
    expect(toSortedUniqueList(['b', null, 'a'])).toEqual([null, 'a', 'b']);
  });

  it('orders numbers by value, not as text', () => {
    expect(toSortedUniqueList([10, 9, 100])).toEqual([9, 10, 100]);
  });

  it('orders false before true', () => {
    expect(toSortedUniqueList([true, false])).toEqual([false, true]);
  });

  it('gives undefined for a missing or empty list', () => {
    expect(toSortedUniqueList(undefined)).toBeUndefined();
    expect(toSortedUniqueList([])).toBeUndefined();
  });
});
