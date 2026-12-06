import type { SharedQueryResultListener } from '../../board/shared-queries/shared-query.types';
import { QueryUpdatesStream } from './query-updates-stream';

export const subscribeToQueryUpdates = <TQueryResult extends object>(
  subscribeToQuery: (listener: SharedQueryResultListener<TQueryResult>) => () => void,
): QueryUpdatesStream<TQueryResult> => {
  let unsubscribe: (() => void) | undefined;

  const stream = new QueryUpdatesStream<TQueryResult>(() => unsubscribe?.());

  unsubscribe = subscribeToQuery((queryResult) => stream.onQueryResult(queryResult));

  return stream;
};
