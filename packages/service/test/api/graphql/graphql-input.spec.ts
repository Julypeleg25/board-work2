import { DEFAULT_SORT, HerdEnvironment, LIMITS } from '@herd/contract';
import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  mooseCodeMatchInputSchema,
  entityIdsInputSchema,
  entitySubscriptionChangesInputSchema,
} from '../../../src/api/graphql/graphql-input.schemas';
import { parseGraphQLInput } from '../../../src/api/graphql/graphql-input.utils';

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

  it('drops null selection fields, so equal queries look the same', () => {
    const query = parseGraphQLInput(boardCountQueryInputSchema, {
      ...selectionQuery,
      selection: { foxIds: ['f1'], owlIds: null },
    });

    expect(query.selection).toEqual({ foxIds: ['f1'] });
  });

  it('rejects an empty id in a board selection', () => {
    const error = getInputError(() =>
      parseGraphQLInput(boardCountQueryInputSchema, { ...selectionQuery, selection: { foxIds: [''] } }),
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toContain('selection.foxIds.0');
  });

  it('treats missing or null entity subscription lists as empty lists', () => {
    expect(
      parseGraphQLInput(entitySubscriptionChangesInputSchema, {
        entitiesToWatch: null,
        entityIdsToUnwatch: undefined,
      }),
    ).toEqual({ entitiesToWatch: [], entityIdsToUnwatch: [] });
  });

  it('accepts watched entities with a version, a null version or none', () => {
    const entitiesToWatch = [{ id: '101', version: 'v1' }, { id: '102', version: null }, { id: '103' }];

    expect(
      parseGraphQLInput(entitySubscriptionChangesInputSchema, {
        entitiesToWatch,
        entityIdsToUnwatch: ['104'],
      }),
    ).toEqual({ entitiesToWatch, entityIdsToUnwatch: ['104'] });
  });

  it('rejects empty entity ids', () => {
    expect(() => parseGraphQLInput(entityIdsInputSchema, ['101', ''])).toThrow(GraphQLError);
    expect(() =>
      parseGraphQLInput(entitySubscriptionChangesInputSchema, { entitiesToWatch: [{ id: '' }] }),
    ).toThrow(GraphQLError);
  });

  it('limits the length of the moose code text', () => {
    const longestText = 'a'.repeat(LIMITS.maxTextLength);

    expect(
      parseGraphQLInput(mooseCodeMatchInputSchema, { eagleIds: ['101'], mooseCodeText: longestText })
        .mooseCodeText,
    ).toBe(longestText);
    expect(() =>
      parseGraphQLInput(mooseCodeMatchInputSchema, { eagleIds: ['101'], mooseCodeText: `${longestText}a` }),
    ).toThrow(GraphQLError);
  });
});
