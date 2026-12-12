import { GraphQLError, type GraphQLFormattedError } from 'graphql';

const INTERNAL_ERROR_MESSAGE = 'Request failed';
const INTERNAL_ERROR_EXTENSIONS = { code: 'INTERNAL_SERVER_ERROR' };

const isInternalGraphQLError = (error: unknown): boolean =>
  !(error instanceof GraphQLError) ||
  (error.originalError !== undefined && !(error.originalError instanceof GraphQLError));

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
