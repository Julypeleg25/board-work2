import { HerdGraphQLError, HerdSocketClosedError } from '../transport/herd-socket';

const PERMANENT_GRAPHQL_FAILURE_CODES: ReadonlySet<string> = new Set([
  'BAD_USER_INPUT',
  'GRAPHQL_VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
]);

const WATCH_REJECTION_CODES: ReadonlySet<string> = new Set([
  'BAD_USER_INPUT',
  'GRAPHQL_VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'ENTITY_VERSION_CHANGES_STREAM_REQUIRED',
]);

export const isDefiniteWatchRejection = (error: unknown): boolean =>
  error instanceof HerdGraphQLError && error.codes.every((code) => WATCH_REJECTION_CODES.has(code));

export const shouldRetryRequest = (error: unknown): boolean => {
  if (error instanceof HerdSocketClosedError) {
    return !error.permanent;
  }
  return (
    !(error instanceof HerdGraphQLError) ||
    !error.codes.some((code) => PERMANENT_GRAPHQL_FAILURE_CODES.has(code))
  );
};
