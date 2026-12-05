import { GraphQLError, type GraphQLFormattedError } from 'graphql';

const INTERNAL_ERROR_MESSAGE = 'Request failed';
const INTERNAL_ERROR_EXTENSIONS = { code: 'INTERNAL_SERVER_ERROR' };

/**
 * Unwrapped GraphQL errors and errors wrapping another GraphQLError are public; all other errors are internal.
 */
const isInternalGraphQLError = (error: unknown): boolean =>
  !(error instanceof GraphQLError) ||
  (error.originalError !== undefined && !(error.originalError instanceof GraphQLError));

/** WebSocket execution results: queries, mutations, subscription setup and subscription events. */
export const formatWebSocketGraphQLError = (error: GraphQLError): GraphQLError =>
  isInternalGraphQLError(error)
    ? new GraphQLError(INTERNAL_ERROR_MESSAGE, {
        nodes: error.nodes,
        source: error.source,
        positions: error.positions,
        path: error.path,
        originalError: error.originalError,
        extensions: INTERNAL_ERROR_EXTENSIONS,
      })
    : error;

/** HTTP responses (Apollo `formatError`); called only for errors. */
export const formatHttpGraphQLError = (
  formattedError: GraphQLFormattedError,
  error: unknown,
): GraphQLFormattedError =>
  isInternalGraphQLError(error)
    ? {
        message: INTERNAL_ERROR_MESSAGE,
        locations: formattedError.locations,
        path: formattedError.path,
        extensions: INTERNAL_ERROR_EXTENSIONS,
      }
    : formattedError;
