import { SubscriptionStream } from './subscription-stream';

/**
 * Retains only the latest pending complete query result: a newer result replaces an unread one. Closing the stream
 * removes its shared-query listener synchronously, so no result arrives after close.
 */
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

  protected clearPendingUpdates(): void {
    this.pendingResult = undefined;
  }
}
