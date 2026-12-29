import { join } from 'node:path';
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import GraphQLJSON from 'graphql-type-json';
import { getGraphQLContext } from '../api/graphql/graphql-context.utils';
import { GRAPHQL_PATH } from '../api/graphql/graphql.constants';
import { formatGraphQLError } from '../api/graphql/graphql-errors.utils';
import { GRAPHQL_WEBSOCKET_OPTIONS } from '../api/graphql/graphql-websocket.options';
import { EaglesModule } from './eagles.module';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      path: GRAPHQL_PATH,
      stopOnApplicationShutdown: true,
      includeStacktraceInErrorResponses: false,
      formatError: formatGraphQLError,
      context: getGraphQLContext,
      subscriptions: { 'graphql-ws': GRAPHQL_WEBSOCKET_OPTIONS },
      typePaths: [join(__dirname, '..', 'api', 'graphql', '*.graphql')],
      resolvers: {
        JSON: GraphQLJSON,
      },
    }),
    EaglesModule,
  ],
})
export class AppModule {}
