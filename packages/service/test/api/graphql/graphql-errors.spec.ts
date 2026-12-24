import { Logger, type ArgumentsHost } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatHttpGraphQLError,
  formatWebSocketGraphQLError,
} from '../../../src/api/graphql/graphql-errors.utils';
import { GraphQLExceptionFilter } from '../../../src/api/graphql/graphql-exception.filter';
import { DATABASE_READ_ERROR_REASON, DatabaseReadError } from '../../../src/database/database-read.errors';

const INTERNAL_ERROR = { message: 'Request failed', extensions: { code: 'INTERNAL_SERVER_ERROR' } };

describe('GraphQL error formatting', () => {
  const clientError = new GraphQLError('ids.0: source identifiers must not be empty', {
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

describe('GraphQLExceptionFilter', () => {
  const graphqlHost = { getType: () => 'graphql' } as unknown as ArgumentsHost;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    Logger.overrideLogger(false);
    logError = vi.spyOn(Logger.prototype, 'error');
  });

  afterEach(() => vi.restoreAllMocks());

  it('logs an unexpected failure and passes it on to be formatted', () => {
    const failure = new Error('connection refused');

    expect(new GraphQLExceptionFilter().catch(failure, graphqlHost)).toBe(failure);
    expect(logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'GraphQL request failed',
        error: expect.objectContaining({ message: 'connection refused' }),
      }),
    );
  });

  it('logs a read that failed because the read database is lagging', () => {
    const laggingError = new DatabaseReadError(DATABASE_READ_ERROR_REASON.READ_DATABASE_LAGGING, 'lagging');

    new GraphQLExceptionFilter().catch(laggingError, graphqlHost);

    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.objectContaining({ reason: 'read_database_lagging' }) }),
    );
  });

  it('does not log errors caused by the client: invalid input and a cancelled read', () => {
    const inputError = new GraphQLError('invalid', { extensions: { code: 'BAD_USER_INPUT' } });
    const cancelledError = new DatabaseReadError(DATABASE_READ_ERROR_REASON.READ_CANCELLED, 'cancelled');

    expect(new GraphQLExceptionFilter().catch(inputError, graphqlHost)).toBe(inputError);
    expect(new GraphQLExceptionFilter().catch(cancelledError, graphqlHost)).toBe(cancelledError);
    expect(logError).not.toHaveBeenCalled();
  });
});
