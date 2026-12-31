import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { CharacterType, eagleSelectionQuerySchema, eagleSelectionSchema } from '../../src/index';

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
  it('accepts a selection with each of the five character types and keeps the character type', () => {
    expect(Object.values(CharacterType)).toEqual([
      'OPERATIONAL',
      'FLYING_DRILL',
      'NOT_FLYING',
      'EMPLOYMENT',
      'TRAINING',
    ]);
    for (const characterType of Object.values(CharacterType)) {
      expect(eagleSelectionQuerySchema.parse({ characterType, selection: {} })).toEqual({
        characterType,
        selection: {},
      });
    }
  });

  it('rejects a missing selection', () => {
    expect(getIssues(eagleSelectionQuerySchema, { characterType: CharacterType.OPERATIONAL })).toHaveLength(
      1,
    );
  });

  it('rejects a missing character type, an earlier name of one and a reality value', () => {
    expect(getIssues(eagleSelectionQuerySchema, { selection: {} })).toHaveLength(1);
    for (const characterType of ['ACTIVE', 'FLIGHT_PRACTICE', 'LIVE', 'LOCAL', '0', 1, null]) {
      expect(getIssues(eagleSelectionQuerySchema, { characterType, selection: {} })).toHaveLength(1);
    }
  });
});
