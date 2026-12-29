import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import { formatGraphQLError, formatWebSocketResult } from '../../../src/api/graphql/graphql-errors.utils';

const INTERNAL_ERROR = { message: 'Request failed', extensions: { code: 'INTERNAL_SERVER_ERROR' } };

describe('GraphQL error formatting', () => {
  const clientError = new GraphQLError('filters.polygons.0: every polygon needs at least 3 corners', {
    extensions: { code: 'BAD_USER_INPUT' },
  });
  const internalError = new GraphQLError('relation "board.eagle_row" does not exist', {
    path: ['eaglesByIds'],
    originalError: new Error('relation "board.eagle_row" does not exist'),
  });

  describe('over HTTP', () => {
    it('returns an error raised for the client as it is', () => {
      const formattedError = clientError.toJSON();

      expect(formatGraphQLError(formattedError, clientError)).toBe(formattedError);
    });

    it('hides the message of an internal error and keeps its path', () => {
      const formattedError = formatGraphQLError(internalError.toJSON(), internalError);

      expect(formattedError).toEqual({ ...INTERNAL_ERROR, locations: undefined, path: ['eaglesByIds'] });
    });

    it('hides an error that is not a GraphQL error at all', () => {
      const formattedError = formatGraphQLError(
        { message: 'connection refused' },
        new Error('connection refused'),
      );

      expect(formattedError).toMatchObject(INTERNAL_ERROR);
    });
  });

  describe('over WebSocket', () => {
    it('returns a result without errors as it is', () => {
      expect(formatWebSocketResult({ data: { boardCount: 2 } })).toEqual({ data: { boardCount: 2 } });
    });

    it('keeps an error raised for the client and hides the message of an internal error', () => {
      const formattedResult = formatWebSocketResult({ data: null, errors: [clientError, internalError] });

      expect(formattedResult).toEqual({
        data: null,
        errors: [clientError.toJSON(), { ...INTERNAL_ERROR, path: ['eaglesByIds'] }],
      });
      expect(JSON.stringify(formattedResult)).not.toContain('eagle_row');
    });
  });
});
