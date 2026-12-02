export const GRAPHQL_PATH = '/graphql';

/** Application error codes the client acts on (its retry policy and watch-rejection check). */
export const ENTITY_VERSION_STREAM_ERROR_CODE = {
  ALREADY_ACTIVE: 'ENTITY_VERSION_CHANGES_STREAM_ALREADY_ACTIVE',
  REQUIRED: 'ENTITY_VERSION_CHANGES_STREAM_REQUIRED',
} as const;
