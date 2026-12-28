import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { HerdEnvironment, HerdMode, eagleSelectionQuerySchema, eagleSelectionSchema } from '../../src/index';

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
  it('accepts every herd environment and every herd mode as the environment', () => {
    for (const herdEnvironment of [...Object.values(HerdEnvironment), ...Object.values(HerdMode)]) {
      expect(eagleSelectionQuerySchema.parse({ herdEnvironment, selection: {} })).toEqual({
        herdEnvironment,
        selection: {},
      });
    }
  });

  it('rejects an unknown environment and a missing selection', () => {
    expect(getIssues(eagleSelectionQuerySchema, { herdEnvironment: 'NOPE', selection: {} })).toHaveLength(1);
    expect(getIssues(eagleSelectionQuerySchema, { herdEnvironment: HerdEnvironment.LIVE })).toHaveLength(1);
  });
});
