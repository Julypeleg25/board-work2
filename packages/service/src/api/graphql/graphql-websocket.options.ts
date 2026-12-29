import type { GraphQLWsSubscriptionsConfig } from '@nestjs/graphql';
import {
  webSocketConnectionClosedCountMetric,
  webSocketConnectionOpenedCountMetric,
} from '../../common/metrics/metrics';
import { formatWebSocketResult } from './graphql-errors.utils';

export const GRAPHQL_WEBSOCKET_OPTIONS: GraphQLWsSubscriptionsConfig = {
  onConnect: () => {
    webSocketConnectionOpenedCountMetric.inc();
  },
  onClose: (_connection, closeCode) => {
    webSocketConnectionClosedCountMetric.inc({ code: String(closeCode) });
  },
  onNext: (_connection, _operationId, _operation, _operationArguments, executionResult) =>
    formatWebSocketResult(executionResult),
};
