import { join } from 'node:path';
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import GraphQLJSON from 'graphql-type-json';
import { WebSocketConnections } from '../api/graphql/web-socket-connections';
import { getGraphQLContext } from '../api/graphql/graphql-context.utils';
import { GRAPHQL_PATH } from '../api/graphql/graphql.constants';
import { formatGraphQLError } from '../api/graphql/graphql-errors.utils';
import { createGraphQLWebSocketOptions } from '../api/graphql/graphql-websocket.options';
import { EaglesModule } from './eagles.module';

@Module({
  imports: [
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [EaglesModule],
      inject: [WebSocketConnections],
      useFactory: (webSocketConnections: WebSocketConnections) => ({
        path: GRAPHQL_PATH,
        includeStacktraceInErrorResponses: false,
        formatError: formatGraphQLError,
        context: getGraphQLContext,
        subscriptions: { 'graphql-ws': createGraphQLWebSocketOptions(webSocketConnections) },
        typePaths: [join(__dirname, '..', 'api', 'graphql', '*.graphql')],
        resolvers: {
          JSON: GraphQLJSON,
        },
      }),
    }),
    EaglesModule,
  ],
})
export class AppModule {}
