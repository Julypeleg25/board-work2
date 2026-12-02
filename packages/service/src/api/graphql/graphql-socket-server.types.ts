import type { GraphQLContext } from './graphql-context.types';

export interface ActiveSocketQuery {
  readonly context: GraphQLContext;
  readonly abortController: AbortController;
}
