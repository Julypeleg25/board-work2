import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { eagleSelectionQuerySchema, eagleSelectionSchema } from '../../src/index';

const getIssues = (schema: ZodType, input: unknown) => {
  const parseResult = schema.safeParse(input);

  return (parseResult.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`);
};

describe('eagleSelectionSchema', () => {
  it('keeps the given id lists and the campaign id', () => {
    expect(eagleSelectionSchema.parse({ foxIds: ['f1'], eagleIds: ['101', '102'], campaignId: 7 })).toEqual({
      foxIds: ['f1'],
      eagleIds: ['101', '102'],
      campaignId: 7,
    });
  });

  it('accepts a selection without any field', () => {
    expect(eagleSelectionSchema.parse({})).toEqual({});
  });

  it('rejects a null field, which a client must leave out', () => {
    expect(getIssues(eagleSelectionSchema, { owlIds: null })).toHaveLength(1);
    expect(getIssues(eagleSelectionSchema, { campaignId: null })).toHaveLength(1);
  });
});

describe('eagleSelectionQuerySchema', () => {
  it('accepts a selection', () => {
    expect(eagleSelectionQuerySchema.parse({ selection: {} })).toEqual({ selection: {} });
  });

  it('rejects a missing selection', () => {
    expect(getIssues(eagleSelectionQuerySchema, {})).toHaveLength(1);
  });
});
