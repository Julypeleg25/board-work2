import type { GraphQLContext, GraphQLRequestOrConnection } from './graphql-context.types';

export const getGraphQLContext = ({ extra }: GraphQLRequestOrConnection): GraphQLContext => ({
  webSocket: extra?.socket,
});
