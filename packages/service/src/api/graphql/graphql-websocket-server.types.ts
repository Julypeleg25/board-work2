import type { GraphQLContext } from './graphql-context.types';

export interface ActiveWebSocketQuery {
  readonly graphqlContext: GraphQLContext;
  readonly queryAbortController: AbortController;
}
