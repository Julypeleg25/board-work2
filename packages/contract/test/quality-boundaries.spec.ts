import { describe, expect, it } from 'vitest';
import { z as zod } from 'zod';
import { DEFAULT_INTEREST_LIMITS, DEFAULT_SORT, firstIssue, LIMITS, withoutNulls } from '../src';

describe('nullish field normalization', () => {
  it.each([undefined, null, 0, false, '', [], ['value']])('preserves the meaning of %j', (value) => {
    expect(withoutNulls({ provided: value })).toEqual(value == null ? {} : { provided: value });
  });

  it('retains null array members and does not modify the input', () => {
    const source = { missing: null, values: [null, false, 0, ''] };
    expect(withoutNulls(source)).toEqual({ values: [null, false, 0, ''] });
    expect(source.missing).toBeNull();
  });
});

describe('validation diagnostics use issue categories', () => {
  it('retains the field path for an ordinary type error even if its message says needs', () => {
    const parsed = zod.object({ field: zod.string({ error: 'needs text' }) }).safeParse({ field: 42 });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(firstIssue(parsed.error)).toBe('field: needs text');
  });

  it('keeps explicit custom messages and handles an empty issue list', () => {
    expect(
      firstIssue(new zod.ZodError([{ code: 'custom', path: ['field'], message: 'explicit detail' }])),
    ).toBe('explicit detail');
    expect(firstIssue(new zod.ZodError([]))).toBe('invalid input');
  });

  it('protects shared protocol and interest defaults at runtime', () => {
    expect(Object.isFrozen(LIMITS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_INTEREST_LIMITS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SORT)).toBe(true);
  });
});
