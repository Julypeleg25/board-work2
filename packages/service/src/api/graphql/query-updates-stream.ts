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

  protected clearPendingUpdates(): void {
    this.pendingResult = undefined;
  }
}
