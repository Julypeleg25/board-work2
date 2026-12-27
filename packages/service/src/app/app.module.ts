import { join } from 'node:path';
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import GraphQLJSON from 'graphql-type-json';
import { GRAPHQL_PATH } from '../api/graphql/graphql.constants';
import { formatHttpGraphQLError } from '../api/graphql/graphql-errors.utils';
import { GraphQLWebSocketServer } from '../api/graphql/graphql-websocket-server';
import { EaglesModule } from './eagles.module';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      path: GRAPHQL_PATH,
      stopOnApplicationShutdown: true,
      includeStacktraceInErrorResponses: false,
      formatError: formatHttpGraphQLError,
      typePaths: [join(__dirname, '..', 'api', 'graphql', '*.graphql')],
      resolvers: {
        JSON: GraphQLJSON,
      },
    }),
    EaglesModule,
  ],
  providers: [GraphQLWebSocketServer],
})
export class AppModule {}
