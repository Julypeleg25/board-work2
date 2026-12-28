import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import {
  formatHttpGraphQLError,
  formatWebSocketGraphQLError,
} from '../../../src/api/graphql/graphql-errors.utils';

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

      expect(formatHttpGraphQLError(formattedError, clientError)).toBe(formattedError);
    });

    it('hides the message of an internal error and keeps its path', () => {
      const formattedError = formatHttpGraphQLError(internalError.toJSON(), internalError);

      expect(formattedError).toEqual({ ...INTERNAL_ERROR, locations: undefined, path: ['eaglesByIds'] });
    });

    it('hides an error that is not a GraphQL error at all', () => {
      const formattedError = formatHttpGraphQLError(
        { message: 'connection refused' },
        new Error('connection refused'),
      );

      expect(formattedError).toMatchObject(INTERNAL_ERROR);
    });
  });

  describe('over WebSocket', () => {
    it('returns an error raised for the client as it is', () => {
      expect(formatWebSocketGraphQLError(clientError)).toBe(clientError);
    });

    it('returns a GraphQL validation error, which has no original error, as it is', () => {
      const validationError = new GraphQLError('Cannot query field "nope" on type "Query".');

      expect(formatWebSocketGraphQLError(validationError)).toBe(validationError);
    });

    it('hides the message of an internal error and keeps its path', () => {
      const formattedError = formatWebSocketGraphQLError(internalError);

      expect(formattedError.toJSON()).toEqual({ ...INTERNAL_ERROR, path: ['eaglesByIds'] });
      expect(JSON.stringify(formattedError)).not.toContain('eagle_row');
    });

    it('keeps an error a resolver raised for the client, even though GraphQL wrapped it', () => {
      const wrappedClientError = new GraphQLError(clientError.message, {
        originalError: clientError,
        extensions: clientError.extensions,
      });

      expect(formatWebSocketGraphQLError(wrappedClientError)).toBe(wrappedClientError);
    });
  });
});
