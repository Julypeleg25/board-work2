import { describe, expect, it } from 'vitest';
import { compareListValues, toSortedUniqueList } from '../../src/common/sorted-list.utils';

describe('compareListValues', () => {
  it('orders text by value, with null first', () => {
    expect(['b', null, 'a'].sort(compareListValues)).toEqual([null, 'a', 'b']);
  });

  it('orders numbers by value, not as text', () => {
    expect([10, 9, 100].sort(compareListValues)).toEqual([9, 10, 100]);
  });

  it('orders false before true', () => {
    expect([true, false].sort(compareListValues)).toEqual([false, true]);
  });

  it('treats equal values as equal', () => {
    expect(compareListValues('a', 'a')).toBe(0);
    expect(compareListValues(null, null)).toBe(0);
  });
});

describe('toSortedUniqueList', () => {
  it('sorts the values and removes duplicates', () => {
    expect(toSortedUniqueList(['b', 'a', 'b'])).toEqual(['a', 'b']);
  });

  it('gives undefined for a missing or empty list', () => {
    expect(toSortedUniqueList(undefined)).toBeUndefined();
    expect(toSortedUniqueList([])).toBeUndefined();
  });
});
