import { describe, expect, it } from 'vitest';
import { boardQueryInputSchema, parseInput, selectionInputSchema } from '../src';

describe('Part 4 flat identity admission', () => {
  it.each(['01', '-1', ' 1', 'abc', '9223372036854775808'])('rejects %s before interning for selections and filters', id => {
    expect(parseInput(selectionInputSchema, { foxIds: [id] }).ok).toBe(false);
    expect(parseInput(boardQueryInputSchema, { herdEnvironment: 'LOCAL', selection: { eagleIds: ['1'] }, filters: { hornet: [id] }, groupBy: [] }).ok).toBe(false);
  });
  it('preserves exact bigint identity and text presets', () => {
    const selection = { eagleIds: ['0', '9223372036854775807'], presetIds: ['p1'] };
    expect(parseInput(selectionInputSchema, selection)).toEqual({ ok: true, value: selection });
  });
});
