import { describe, expect, it } from 'vitest';
import { stringifyWithSortedKeys } from '../../src/index';

describe('stringifyWithSortedKeys', () => {
  it('gives the same text for objects that differ only in key order, at every depth', () => {
    expect(stringifyWithSortedKeys({ b: 1, a: { d: [{ f: 1, e: 2 }], c: null } })).toBe(
      stringifyWithSortedKeys({ a: { c: null, d: [{ e: 2, f: 1 }] }, b: 1 }),
    );
    expect(stringifyWithSortedKeys({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('keeps the order of list items', () => {
    expect(stringifyWithSortedKeys(['b', 'a'])).toBe('["b","a"]');
  });

  it('leaves out properties without a value, like JSON does', () => {
    expect(stringifyWithSortedKeys({ a: undefined, b: null })).toBe('{"b":null}');
  });

  it('escapes text, so a value cannot imitate another structure', () => {
    expect(stringifyWithSortedKeys({ a: '","b":"x' })).toBe(JSON.stringify({ a: '","b":"x' }));
  });

  it('serializes plain values like JSON does', () => {
    expect(stringifyWithSortedKeys('a')).toBe('"a"');
    expect(stringifyWithSortedKeys(1)).toBe('1');
    expect(stringifyWithSortedKeys(null)).toBe('null');
  });
});
