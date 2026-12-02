import { SubscriptionStream } from './subscription-stream';

/**
 * Retains only the latest pending complete query result: a newer result replaces an unread one. Closing the stream
 * removes its shared-query listener synchronously, so no result arrives after close.
 */
export class QueryUpdatesStream<QueryResult extends object> extends SubscriptionStream<QueryResult> {
  private pendingResult?: QueryResult;

  onQueryResult(result: QueryResult): void {
    this.pendingResult = result;
    this.onUpdateAvailable();
  }

  protected getNextUpdate(): QueryResult | undefined {
    const result = this.pendingResult;
    this.pendingResult = undefined;

    return result;
  }

  protected clearPendingUpdates(): void {
    this.pendingResult = undefined;
  }
}
