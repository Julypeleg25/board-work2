import { CharacterType, eagleSelectionQuerySchema } from '@herd/models';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { z, type ZodType } from 'zod';
import {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  eagleBankInputSchema,
  eagleCodeSearchInputSchema,
} from '../../../src/api/graphql/graphql-input.schemas';
import { DEFAULT_SORT } from '../../../src/api/graphql/graphql.constants';
import { parseGraphQLInput } from '../../../src/api/graphql/graphql-input.utils';

vi.mock('../../../src/eagles/lookup/hebrew-keyboard.utils', () => ({
  convertEnglishKeysToHebrew: (text: string) => `hebrew(${text})`,
}));

const getIssues = (schema: ZodType, input: unknown) => {
  const parseResult = schema.safeParse(input);

  return (parseResult.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`);
};

const getInputError = (parse: () => unknown): GraphQLError => {
  try {
    parse();
  } catch (error) {
    return error as GraphQLError;
  }

  throw new Error('Expected the input to be rejected');
};

describe('parseGraphQLInput', () => {
  const schema = z.object({ name: z.string(), tags: z.array(z.string().min(1, 'tag must not be empty')) });

  it('returns the parsed input', () => {
    expect(parseGraphQLInput(schema, { name: 'a', tags: ['b'] })).toEqual({ name: 'a', tags: ['b'] });
  });

  it('rejects invalid input as a client error that names every invalid field', () => {
    const error = getInputError(() => parseGraphQLInput(schema, { name: 1, tags: ['ok', ''] }));

    expect(error).toBeInstanceOf(GraphQLError);
    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toMatch(/^name: .+; tags\.1: tag must not be empty$/);
  });

  it('reports an issue on the input itself without a field prefix', () => {
    const error = getInputError(() => parseGraphQLInput(z.string().min(1, 'must not be empty'), ''));

    expect(error.message).toBe('must not be empty');
  });
});

describe('GraphQL input schemas', () => {
  const selectionQuery = { characterType: CharacterType.OPERATIONAL, selection: { foxIds: ['f1'] } };
  const boardSchemas = [
    boardQueryInputSchema,
    boardCountQueryInputSchema,
    eagleSelectionQuerySchema,
    eagleBankInputSchema,
  ];
  const boardInput = { selection: { foxIds: ['f1'] }, groupBy: [] };

  it('accepts every character type on board, count, filter-options and bank inputs', () => {
    for (const schema of boardSchemas) {
      for (const characterType of Object.values(CharacterType)) {
        expect(getIssues(schema, { ...boardInput, characterType })).toEqual([]);
      }
    }
  });

  it('keeps the character type of a board, count and filter-options query', () => {
    for (const schema of [boardQueryInputSchema, boardCountQueryInputSchema, eagleSelectionQuerySchema]) {
      expect(
        parseGraphQLInput(schema, { ...boardInput, characterType: CharacterType.NOT_FLYING }),
      ).toMatchObject({ characterType: CharacterType.NOT_FLYING });
    }
  });

  it('requires and keeps the character type of a text search within supplied eagle ids', () => {
    const search = { selection: { eagleIds: ['e1'] }, filters: { mooseCodes: ['ab'] }, groupBy: [] };

    for (const schema of [boardQueryInputSchema, boardCountQueryInputSchema]) {
      expect(getIssues(schema, search)).toHaveLength(1);
      expect(parseGraphQLInput(schema, { ...search, characterType: CharacterType.EMPLOYMENT })).toMatchObject(
        {
          characterType: CharacterType.EMPLOYMENT,
          selection: { eagleIds: ['e1'] },
          filters: { mooseCodes: ['ab'] },
        },
      );
    }
  });

  it('rejects a missing, renamed or reality value as the character type', () => {
    for (const schema of boardSchemas) {
      expect(getIssues(schema, boardInput)).toHaveLength(1);
      for (const characterType of ['ACTIVE', 'LIVE', '0', '1', '2', 0, 1, 2, null, 'operational']) {
        expect(getIssues(schema, { ...boardInput, characterType })).toHaveLength(1);
      }
      expect(getIssues(schema, { ...boardInput, herdMode: 'OPERATIONAL' })).toHaveLength(1);
    }
  });

  it('treats missing or null board filters and sort as no filters and the default sort', () => {
    for (const absent of [undefined, null]) {
      expect(
        parseGraphQLInput(boardQueryInputSchema, {
          ...selectionQuery,
          filters: absent,
          sort: absent,
          groupBy: [],
        }),
      ).toMatchObject({ filters: {}, sort: DEFAULT_SORT, groupBy: [] });
      expect(
        parseGraphQLInput(boardCountQueryInputSchema, { ...selectionQuery, filters: absent }),
      ).toMatchObject({
        filters: {},
      });
    }
  });

  it('rejects a null selection field as a client error that names the field', () => {
    const error = getInputError(() =>
      parseGraphQLInput(boardCountQueryInputSchema, {
        ...selectionQuery,
        selection: { foxIds: ['f1'], owlIds: null },
      }),
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toContain('selection.owlIds');
  });
});

describe('eagleCodeSearchInputSchema', () => {
  const characterType = CharacterType.OPERATIONAL;

  it('searches the given eagles for the text after the keyboard conversion', () => {
    expect(
      eagleCodeSearchInputSchema.parse({ characterType, eagleIds: ['101', '102'], text: 'akuo' }),
    ).toEqual({
      characterType,
      selection: { eagleIds: ['101', '102'] },
      filters: { mooseCodes: ['hebrew(akuo)'] },
    });
  });

  it('treats a missing, null or empty text as no text filter', () => {
    for (const text of [undefined, null, '']) {
      expect(eagleCodeSearchInputSchema.parse({ characterType, eagleIds: ['101'], text })).toEqual({
        characterType,
        selection: { eagleIds: ['101'] },
        filters: { mooseCodes: [] },
      });
    }
  });

  it('treats missing or null eagle ids as no eagles', () => {
    for (const eagleIds of [undefined, null]) {
      expect(eagleCodeSearchInputSchema.parse({ characterType, eagleIds, text: 'אב' })).toMatchObject({
        selection: { eagleIds: [] },
      });
    }
  });

  it('rejects a missing character type', () => {
    expect(getIssues(eagleCodeSearchInputSchema, { eagleIds: ['101'], text: 'אב' })).toHaveLength(1);
  });
});

describe('eagleBankInputSchema', () => {
  it('keeps only the selection fields, without the character type', () => {
    expect(
      eagleBankInputSchema.parse({ characterType: CharacterType.TRAINING, foxIds: ['f1'], hawkIds: [] }),
    ).toEqual({
      foxIds: ['f1'],
      hawkIds: [],
    });
  });

  it('accepts elephant ids but does not select by them', () => {
    expect(
      eagleBankInputSchema.parse({ characterType: CharacterType.TRAINING, elephantIds: ['el1'] }),
    ).toEqual({});
  });
});
