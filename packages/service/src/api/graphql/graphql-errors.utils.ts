import { GraphQLError, type GraphQLFormattedError } from 'graphql';

const UNEXPECTED_ERROR_MESSAGE = 'Request failed';
const UNEXPECTED_ERROR_EXTENSIONS = { code: 'INTERNAL_SERVER_ERROR' };

/**
 * GraphQL's own document and variable errors carry no original error, and resolvers report intended failures by
 * throwing a GraphQLError. Any other error a resolver threw (database, driver, programming) is unexpected: its
 * message is not sent to the client.
 */
const isPublicGraphQLError = (error: unknown): boolean =>
  error instanceof GraphQLError &&
  (error.originalError === undefined || error.originalError instanceof GraphQLError);

/** WebSocket execution results: queries, mutations, subscription setup and subscription events. */
export const formatGraphQLError = (error: GraphQLError): GraphQLError =>
  isPublicGraphQLError(error)
    ? error
    : new GraphQLError(UNEXPECTED_ERROR_MESSAGE, {
        nodes: error.nodes,
        source: error.source,
        positions: error.positions,
        path: error.path,
        originalError: error.originalError,
        extensions: UNEXPECTED_ERROR_EXTENSIONS,
      });

/** HTTP responses (Apollo `formatError`); called only for errors. */
export const formatGraphQLHttpError = (
  formattedError: GraphQLFormattedError,
  error: unknown,
): GraphQLFormattedError =>
  isPublicGraphQLError(error)
    ? formattedError
    : {
        message: UNEXPECTED_ERROR_MESSAGE,
        locations: formattedError.locations,
        path: formattedError.path,
        extensions: UNEXPECTED_ERROR_EXTENSIONS,
      };
