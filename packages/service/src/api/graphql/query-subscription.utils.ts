import type { SharedQueryResultListener } from '../../board/shared-queries/shared-query.types';
import { QueryUpdatesStream } from './query-updates-stream';

/**
 * Ties a stream to its shared-query listener: closing the stream unsubscribes. `subscribe` may deliver the saved
 * result synchronously, before it returns `unsubscribe`; that only stores the event. A throwing `subscribe` has
 * registered nothing, so its error simply propagates.
 */
export const subscribeToQueryUpdates = <Event extends object>(
  subscribe: (listener: SharedQueryResultListener<Event>) => () => void,
): QueryUpdatesStream<Event> => {
  let unsubscribe: (() => void) | undefined;

  const stream = new QueryUpdatesStream<Event>(() => unsubscribe?.());

  unsubscribe = subscribe((event) => stream.onQueryResult(event));

  return stream;
};
