import type { BoardQueryKind } from '../../../board/query/board-query.types';
import type { QuerySubscriber } from './query-updates-stream.types';
import { SubscriptionStream } from './subscription-stream';

export class QueryUpdatesStream<TQueryResult extends object> extends SubscriptionStream<TQueryResult> {
  private pendingResult?: TQueryResult;

  onQueryResult(queryResult: TQueryResult): void {
    this.pendingResult = queryResult;
    this.onUpdateAvailable();
  }

  protected getNextUpdate(): TQueryResult | undefined {
    const queryResult = this.pendingResult;
    this.pendingResult = undefined;

    return queryResult;
  }
}

export const subscribeToQueryUpdates = <TQueryResult extends object>(
  queryKind: BoardQueryKind,
  subscribeToQuery: QuerySubscriber<TQueryResult>,
): QueryUpdatesStream<TQueryResult> => {
  const stream = new QueryUpdatesStream<TQueryResult>(queryKind, () => unsubscribe());
  const unsubscribe = subscribeToQuery((queryResult) => stream.onQueryResult(queryResult));

  return stream;
};
