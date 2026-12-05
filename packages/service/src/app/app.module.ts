import { join } from 'node:path';
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module, type DynamicModule } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import GraphQLJSON from 'graphql-type-json';
import { GRAPHQL_PATH } from '../api/graphql/graphql.constants';
import { createHttpGraphQLContext } from '../api/graphql/graphql-http-context.utils';
import { formatHttpGraphQLError } from '../api/graphql/graphql-errors.utils';
import { GraphQLWebSocketServer } from '../api/graphql/graphql-websocket-server';
import { ConfigModule } from '../config/config.module';
import type { ServiceConfig } from '../config/service-config.types';
import { EaglesModule } from './eagles.module';

@Module({})
export class AppModule {
  static forRoot(config: ServiceConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          path: GRAPHQL_PATH,
          includeStacktraceInErrorResponses: false,
          // Apollo keeps unexpected error messages; WebSocket results are formatted in GraphQLWebSocketServer.
          formatError: formatHttpGraphQLError,
          context: createHttpGraphQLContext,
          typePaths: [join(__dirname, '..', 'api', 'graphql', '*.graphql')],
          resolvers: {
            JSON: GraphQLJSON,
          },
        }),
        EaglesModule,
      ],
      providers: [GraphQLWebSocketServer],
    };
  }
}
