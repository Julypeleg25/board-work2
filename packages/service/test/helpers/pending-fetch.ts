export interface PendingFetch<TFetchResult> {
  resolve(fetchResult: TFetchResult): void;
  reject(error: Error): void;
}
