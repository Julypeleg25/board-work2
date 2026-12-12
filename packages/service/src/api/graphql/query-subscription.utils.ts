import type { BoardQueryKind } from '../../board/query/board-query.types';
import type { SharedQueryResultListener } from '../../board/shared-queries/shared-query.types';
import { QueryUpdatesStream } from './query-updates-stream';

export const subscribeToQueryUpdates = <TQueryResult extends object>(
  queryKind: BoardQueryKind,
  subscribeToQuery: (listener: SharedQueryResultListener<TQueryResult>) => () => void,
): QueryUpdatesStream<TQueryResult> => {
  const stream = new QueryUpdatesStream<TQueryResult>(queryKind, () => unsubscribe());
  const unsubscribe = subscribeToQuery((queryResult) => stream.onQueryResult(queryResult));

  return stream;
};
