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
import { formatErrorSummary } from '../../common/error-log.utils';
import { registerCollectedGauge } from '../../common/metrics/metrics.utils';
import { EntityDataVersionSubscriptions } from '../../eagles/entities/entity-data-version-subscriptions';
import type { GraphQLContext } from './graphql-context.types';
import { GRAPHQL_PATH } from './graphql.constants';
import { formatGraphQLError } from './graphql-errors.utils';
import { SOCKET_CLOSE_TIMEOUT_MS } from './graphql-socket-server.constants';
import type { ActiveSocketQuery } from './graphql-socket-server.types';

@Injectable()
export class GraphQLSocketServer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(GraphQLSocketServer.name);
  private webSocketServer?: WebSocketServer;
  private graphqlWsServer?: Disposable;
  private shutdownPromise?: Promise<void>;
  /**
   * In-flight query controllers per socket. graphql-ws cannot cancel a running query, so a client Complete or a
   * socket close aborts its database work here.
   */
  private readonly activeQueriesBySocket = new WeakMap<WebSocket, Map<string, ActiveSocketQuery>>();

  constructor(
    private readonly schemaHost: GraphQLSchemaHost,
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly entityDataVersionSubscriptions: EntityDataVersionSubscriptions,
    @Inject(SERVICE_CONFIG) private readonly config: ServiceConfig,
  ) {
    registerCollectedGauge(
      'eagles_bff_open_websocket_connections',
      'Open GraphQL WebSocket connections.',
      [],
      (recordValue) => recordValue({}, this.webSocketServer?.clients.size ?? 0),
    );
  }

  onApplicationBootstrap(): void {
    const httpServer: Server = this.httpAdapterHost.httpAdapter.getHttpServer();
    // ws 8.23 supports closeTimeout, but @types/ws 8.18.2 does not declare it. It bounds each socket's closing
    // handshake wait; an unresponsive client is destroyed after it.
    const options: WebSocket.ServerOptions & { closeTimeout: number } = {
      server: httpServer,
      path: GRAPHQL_PATH,
      maxPayload: this.config.transport.maxRequestSizeBytes,
      closeTimeout: SOCKET_CLOSE_TIMEOUT_MS,
    };
    const webSocketServer = new WebSocketServer(options);
    this.webSocketServer = webSocketServer;

    webSocketServer.on('error', (error) => {
      this.logger.error(`WebSocket server error: ${formatErrorSummary(error)}`);
    });
    webSocketServer.on('connection', (socket) => {
      this.initializeSocket(socket);
    });

    this.graphqlWsServer = useServer(
      {
        schema: this.schemaHost.schema,
        context: (connection, { id }, args): GraphQLContext => {
          const socket = connection.extra.socket;

          if (getOperationAST(args.document, args.operationName)?.operation !== 'query') {
            return { socket };
          }

          const abortController = new AbortController();
          const context: GraphQLContext = {
            socket,
            queryAbortSignal: abortController.signal,
          };
          const activeQueries = this.activeQueriesBySocket.get(socket);

          if (!activeQueries || socket.readyState !== WebSocket.OPEN || !(id in connection.subscriptions)) {
            abortController.abort();
          } else {
            activeQueries.set(id, { context, abortController });
          }

          return context;
        },
        // Execution errors travel inside Next messages (also when a subscription fails to start); successful
        // results are sent unchanged. Error messages carry only GraphQL's own document validation errors.
        onNext: (_context, _message, _args, result) =>
          result.errors ? { ...result, errors: result.errors.map(formatGraphQLError) } : undefined,
        onOperation: ({ extra: { socket } }, { id }, { contextValue }) => {
          const activeQueries = this.activeQueriesBySocket.get(socket);

          if (activeQueries && activeQueries.get(id)?.context === contextValue) {
            activeQueries.delete(id);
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

  private initializeSocket(socket: WebSocket): void {
    const activeQueries = new Map<string, ActiveSocketQuery>();
    this.activeQueriesBySocket.set(socket, activeQueries);

    socket.on('message', (data) => {
      this.handleQueryCancellation(activeQueries, data);
    });

    if (process.env.HERD_BOARD_ROWS_DEBUG === '1') {
      socket.on('error', (error) => this.logger.warn(`Socket error: ${formatErrorSummary(error)}`));
      socket.on('close', (code, reason) =>
        this.logger.warn(`Socket closed: ${code} ${reason.toString()} buffered=${socket.bufferedAmount}`),
      );
    }

    socket.once('close', () => {
      for (const { abortController } of activeQueries.values()) {
        abortController.abort();
      }

      // The socket's 'message' listener and in-flight operation contexts can keep the socket, and so this map,
      // reachable after close; clearing releases the aborted controllers and their contexts at once.
      activeQueries.clear();
      this.activeQueriesBySocket.delete(socket);
      this.entityDataVersionSubscriptions.closeUpdateStream(socket);
    });
  }

  /** Handles client cancellation. `onOperation` only removes queries that completed normally. */
  private handleQueryCancellation(activeQueries: Map<string, ActiveSocketQuery>, data: RawData): void {
    if (!activeQueries.size) return;

    let message: Message;

    try {
      message = parseMessage(data.toString());
    } catch {
      // graphql-ws closes the socket for invalid frames. A throw in a ws listener would be uncaught.
      return;
    }

    if (message.type !== MessageType.Complete) return;

    const query = activeQueries.get(message.id);
    activeQueries.delete(message.id);
    query?.abortController.abort();
  }

  private async shutdownWebSocketServer(): Promise<void> {
    if (!this.graphqlWsServer) return;

    try {
      await this.graphqlWsServer.dispose();
    } catch (error: unknown) {
      // Signals a failed graceful shutdown to the orchestrator.
      process.exitCode = 1;
      this.logger.error(`WebSocket shutdown failed: ${formatErrorSummary(error)}`);
    }
  }
}
