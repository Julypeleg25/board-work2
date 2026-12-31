import {
  GraphQLError,
  type ExecutionResult,
  type FormattedExecutionResult,
  type GraphQLFormattedError,
} from 'graphql';

const INTERNAL_ERROR_MESSAGE = 'Request failed';
const INTERNAL_ERROR_EXTENSIONS = { code: 'INTERNAL_SERVER_ERROR' };

const isInternalGraphQLError = (error: unknown): boolean =>
  !(error instanceof GraphQLError) ||
  (error.originalError !== undefined && !(error.originalError instanceof GraphQLError));

export const formatGraphQLError = (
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

export const formatWebSocketResult = (executionResult: ExecutionResult): FormattedExecutionResult => ({
  ...executionResult,
  errors: executionResult.errors?.map((error) => formatGraphQLError(error.toJSON(), error)),
});
