import type { SharedQueryResultListener } from '../../board/shared-queries/shared-query.types';
import { QueryUpdatesStream } from './query-updates-stream';

/**
 * Ties a stream to its shared-query listener: closing the stream unsubscribes. `subscribeToQuery` may deliver the
 * saved query result synchronously, before it returns `unsubscribe`; that only stores the update. A throwing
 * `subscribeToQuery` has registered nothing, so its error simply propagates.
 */
export const subscribeToQueryUpdates = <TQueryResult extends object>(
  subscribeToQuery: (listener: SharedQueryResultListener<TQueryResult>) => () => void,
): QueryUpdatesStream<TQueryResult> => {
  let unsubscribe: (() => void) | undefined;

  const stream = new QueryUpdatesStream<TQueryResult>(() => unsubscribe?.());

  unsubscribe = subscribeToQuery((queryResult) => stream.onQueryResult(queryResult));

  return stream;
};
