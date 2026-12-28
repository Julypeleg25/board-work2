import type { BoardQueryKind } from '../../../board/query/board-query.types';
import type { QuerySubscriber } from './query-subscription.types';
import { QueryUpdatesStream } from './query-updates-stream';

export const subscribeToQueryUpdates = <TQueryResult extends object>(
  queryKind: BoardQueryKind,
  subscribeToQuery: QuerySubscriber<TQueryResult>,
): QueryUpdatesStream<TQueryResult> => {
  const stream = new QueryUpdatesStream<TQueryResult>(queryKind, () => unsubscribe());
  const unsubscribe = subscribeToQuery((queryResult) => stream.onQueryResult(queryResult));

  return stream;
};
