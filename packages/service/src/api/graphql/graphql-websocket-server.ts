import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import type { Disposable } from 'graphql-ws';
import { useServer } from 'graphql-ws/lib/use/ws';
import { WebSocketServer } from 'ws';
import type { Server } from 'node:http';
import { MAX_REQUEST_SIZE_BYTES } from '../../config/service-config.constants';
import {
  webSocketConnectionClosedCountMetric,
  webSocketConnectionOpenedCountMetric,
} from '../../common/metrics/metrics';
import { registerGaugeWithCollector } from '../../common/metrics/metrics.utils';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { GRAPHQL_PATH, WEBSOCKET_CLOSE_TIMEOUT_MS } from './graphql.constants';
import { formatWebSocketGraphQLError } from './graphql-errors.utils';
import type {
  GraphQLWebSocketContext,
  GraphQLWebSocketServerOptions,
} from './graphql-websocket-server.types';

const logger = new Logger('GraphQLWebSocketServer');

@Injectable()
export class GraphQLWebSocketServer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private webSocketServer!: WebSocketServer;
  private graphqlWsServerHandle?: Disposable;

  constructor(
    private readonly schemaHost: GraphQLSchemaHost,
    private readonly httpAdapterHost: HttpAdapterHost,
  ) {
    registerGaugeWithCollector(
      'eagles_bff_open_websocket_connections',
      'Open GraphQL WebSocket connections.',
      [],
      (setGaugeValue) => setGaugeValue({}, this.webSocketServer.clients.size),
    );
  }

  onApplicationBootstrap(): void {
    const httpServer: Server = this.httpAdapterHost.httpAdapter.getHttpServer();
    const options: GraphQLWebSocketServerOptions = {
      server: httpServer,
      path: GRAPHQL_PATH,
      maxPayload: MAX_REQUEST_SIZE_BYTES,
      closeTimeout: WEBSOCKET_CLOSE_TIMEOUT_MS,
    };
    const webSocketServer = new WebSocketServer(options);
    this.webSocketServer = webSocketServer;

    webSocketServer.on('error', (error) => {
      logger.error({ message: 'WebSocket server error', error: getErrorInfo(error) });
    });
    webSocketServer.on('connection', (webSocket) => {
      webSocketConnectionOpenedCountMetric.inc();
      webSocket.once('close', (closeCode) => {
        webSocketConnectionClosedCountMetric.inc({ code: String(closeCode) });
      });
    });

    this.graphqlWsServerHandle = useServer(
      {
        schema: this.schemaHost.schema,
        context: (connection): GraphQLWebSocketContext => ({ webSocket: connection.extra.socket }),
        onNext: (_context, _message, _operationArgs, executionResult) =>
          executionResult.errors
            ? { ...executionResult, errors: executionResult.errors.map(formatWebSocketGraphQLError) }
            : undefined,
      },
      webSocketServer,
    );
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.graphqlWsServerHandle?.dispose();
  }
}
