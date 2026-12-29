import type { GraphQLWsSubscriptionsConfig } from '@nestjs/graphql';
import {
  webSocketConnectionClosedCountMetric,
  webSocketConnectionOpenedCountMetric,
} from '../../common/metrics/metrics';
import type { WebSocketConnections } from './web-socket-connections';
import type { GraphQLWebSocketConnection } from './graphql-context.types';
import { formatWebSocketResult } from './graphql-errors.utils';

export const createGraphQLWebSocketOptions = (
  webSocketConnections: WebSocketConnections,
): GraphQLWsSubscriptionsConfig => ({
  onConnect: ({ extra }) => {
    webSocketConnections.add((extra as GraphQLWebSocketConnection).socket);
    webSocketConnectionOpenedCountMetric.inc();
  },
  onClose: ({ extra }, closeCode) => {
    webSocketConnections.remove((extra as GraphQLWebSocketConnection).socket);
    webSocketConnectionClosedCountMetric.inc({ code: String(closeCode) });
  },
  onNext: (_connection, _operationId, _operation, _operationArguments, executionResult) =>
    formatWebSocketResult(executionResult),
});
