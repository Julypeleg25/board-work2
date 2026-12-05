import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import { getOperationAST } from 'graphql';
import { MessageType, parseMessage, type Disposable, type Message } from 'graphql-ws';
import { useServer } from 'graphql-ws/lib/use/ws';
import WebSocket, { type RawData, WebSocketServer } from 'ws';
import type { Server } from 'node:http';
import { SERVICE_CONFIG } from '../../config/config.tokens';
import type { ServiceConfig } from '../../config/service-config.types';
import { registerGaugeWithCollector } from '../../common/metrics/metrics.utils';
import { EntityDataVersionSubscriptions } from '../../eagles/entities/entity-data-version-subscriptions';
import type { GraphQLContext } from './graphql-context.types';
import { GRAPHQL_PATH } from './graphql.constants';
import { formatWebSocketGraphQLError } from './graphql-errors.utils';
import { WEBSOCKET_CLOSE_TIMEOUT_MS } from './graphql-websocket-server.constants';
import type { ActiveWebSocketQuery } from './graphql-websocket-server.types';

@Injectable()
export class GraphQLWebSocketServer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(GraphQLWebSocketServer.name);
  private webSocketServer?: WebSocketServer;
  // graphql-ws owns this protocol integration; the ws server owns the HTTP-bound WebSocket connections.
  private graphqlWsServerHandle?: Disposable;
  private shutdownPromise?: Promise<void>;
  /**
   * In-flight query controllers per WebSocket. graphql-ws cannot cancel a running query, so a client Complete or a
   * WebSocket close aborts its database work here.
   */
  private readonly activeQueriesByWebSocket = new WeakMap<WebSocket, Map<string, ActiveWebSocketQuery>>();

  constructor(
    private readonly schemaHost: GraphQLSchemaHost,
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly entityDataVersionSubscriptions: EntityDataVersionSubscriptions,
    @Inject(SERVICE_CONFIG) private readonly config: ServiceConfig,
  ) {
    registerGaugeWithCollector(
      'eagles_bff_open_websocket_connections',
      'Open GraphQL WebSocket connections.',
      [],
      (setGaugeValue) => setGaugeValue({}, this.webSocketServer?.clients.size ?? 0),
    );
  }

  onApplicationBootstrap(): void {
    const httpServer: Server = this.httpAdapterHost.httpAdapter.getHttpServer();
    // ws 8.23.0 waits this long for the closing handshake after close(); @types/ws 8.18.2 omits the option.
    const options: WebSocket.ServerOptions & { closeTimeout: number } = {
      server: httpServer,
      path: GRAPHQL_PATH,
      maxPayload: this.config.transport.maxRequestSizeBytes,
      closeTimeout: WEBSOCKET_CLOSE_TIMEOUT_MS,
    };
    const webSocketServer = new WebSocketServer(options);
    this.webSocketServer = webSocketServer;

    webSocketServer.on('error', (error) => {
      this.logger.error(
        'WebSocket server error',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    });
    webSocketServer.on('connection', (webSocket) => {
      this.initializeWebSocket(webSocket);
    });

    this.graphqlWsServerHandle = useServer(
      {
        schema: this.schemaHost.schema,
        context: (connection, { id: operationId }, operationArgs): GraphQLContext => {
          const webSocket = connection.extra.socket;

          if (getOperationAST(operationArgs.document, operationArgs.operationName)?.operation !== 'query') {
            return { webSocket };
          }

          const queryAbortController = new AbortController();
          const graphqlContext: GraphQLContext = {
            webSocket,
            queryCancellationSignal: queryAbortController.signal,
          };
          const activeQueries = this.activeQueriesByWebSocket.get(webSocket);

          if (!activeQueries || webSocket.readyState !== WebSocket.OPEN || !(operationId in connection.subscriptions)) {
            queryAbortController.abort();
          } else {
            activeQueries.set(operationId, { graphqlContext, queryAbortController });
          }

          return graphqlContext;
        },
        // Execution errors travel inside Next messages, including subscription setup failures. Successful results are
        // unchanged; internal errors are masked while client-safe GraphQL errors retain their details.
        onNext: (_context, _message, _operationArgs, executionResult) =>
          executionResult.errors
            ? { ...executionResult, errors: executionResult.errors.map(formatWebSocketGraphQLError) }
            : undefined,
        onOperation: ({ extra: { socket: webSocket } }, { id: operationId }, { contextValue }) => {
          const activeQueries = this.activeQueriesByWebSocket.get(webSocket);

          if (activeQueries && activeQueries.get(operationId)?.graphqlContext === contextValue) {
            activeQueries.delete(operationId);
          }
        },
      },
      webSocketServer,
    );
  }

  /** Repeated calls share the first shutdown. */
  beforeApplicationShutdown(): Promise<void> {
    return (this.shutdownPromise ??= this.shutdownWebSocketServer());
  }

  private initializeWebSocket(webSocket: WebSocket): void {
    const activeQueries = new Map<string, ActiveWebSocketQuery>();
    this.activeQueriesByWebSocket.set(webSocket, activeQueries);

    webSocket.on('message', (messageData) => {
      this.handleQueryCancellationMessage(activeQueries, messageData);
    });

    webSocket.once('close', () => {
      for (const { queryAbortController } of activeQueries.values()) {
        queryAbortController.abort();
      }

      // The WebSocket's 'message' listener and in-flight operation contexts can keep this map reachable after close;
      // clearing releases the aborted controllers and their contexts at once.
      activeQueries.clear();
      this.activeQueriesByWebSocket.delete(webSocket);
      this.entityDataVersionSubscriptions.closeUpdateStream(webSocket);
    });
  }

  /** Handles client cancellation. `onOperation` only removes queries that completed normally. */
  private handleQueryCancellationMessage(
    activeQueries: Map<string, ActiveWebSocketQuery>,
    messageData: RawData,
  ): void {
    if (!activeQueries.size) return;

    let message: Message;

    try {
      message = parseMessage(messageData.toString());
    } catch {
      // graphql-ws closes the WebSocket for invalid frames. A throw in a ws listener would be uncaught.
      return;
    }

    if (message.type !== MessageType.Complete) return;

    const activeQuery = activeQueries.get(message.id);
    activeQueries.delete(message.id);
    activeQuery?.queryAbortController.abort();
  }

  private async shutdownWebSocketServer(): Promise<void> {
    if (!this.graphqlWsServerHandle) return;

    try {
      await this.graphqlWsServerHandle.dispose();
    } catch (error: unknown) {
      // Signals a failed graceful shutdown to the orchestrator.
      process.exitCode = 1;
      this.logger.error(
        'WebSocket shutdown failed',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    }
  }
}
