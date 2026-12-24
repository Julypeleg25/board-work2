import { join } from 'node:path';
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { GraphQLModule } from '@nestjs/graphql';
import GraphQLJSON from 'graphql-type-json';
import { GRAPHQL_PATH } from '../api/graphql/graphql.constants';
import { formatHttpGraphQLError } from '../api/graphql/graphql-errors.utils';
import { GraphQLExceptionFilter } from '../api/graphql/graphql-exception.filter';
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
      providers: [GraphQLWebSocketServer, { provide: APP_FILTER, useClass: GraphQLExceptionFilter }],
    };
  }
}
