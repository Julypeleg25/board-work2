import { HerdEnvironment, HerdMode } from '@herd/models';
import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';
import {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  eagleBankInputSchema,
} from '../../../src/api/graphql/graphql-input.schemas';
import { DEFAULT_SORT } from '../../../src/api/graphql/graphql.constants';
import { parseGraphQLInput } from '../../../src/api/graphql/graphql-input.utils';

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
  const selectionQuery = { herdEnvironment: HerdEnvironment.LIVE, selection: { foxIds: ['f1'] } };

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

describe('eagleBankInputSchema', () => {
  it('keeps only the selection fields, without the herd mode', () => {
    expect(eagleBankInputSchema.parse({ herdMode: HerdMode.ACTIVE, foxIds: ['f1'], hawkIds: [] })).toEqual({
      foxIds: ['f1'],
      hawkIds: [],
    });
  });

  it('accepts elephant ids but does not select by them', () => {
    expect(eagleBankInputSchema.parse({ herdMode: HerdMode.ACTIVE, elephantIds: ['el1'] })).toEqual({});
  });

  it('requires a herd mode, and does not accept a herd environment in its place', () => {
    expect(getIssues(eagleBankInputSchema, { foxIds: ['f1'] })).toHaveLength(1);
    expect(getIssues(eagleBankInputSchema, { herdMode: HerdEnvironment.LIVE })).toHaveLength(1);
  });
});
