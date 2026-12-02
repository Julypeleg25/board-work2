/** One wanted subscription: `key` identifies it, `queryKey` decides when it must be reopened. */
export interface SubscriptionRequest {
  key: string;
  queryKey: string;
  requestGeneration?: number;
}

/**
 * Keeps exactly one open subscription per requested key and touches only the keys whose request changed.
  */
export class SubscriptionSet<Request extends SubscriptionRequest> {
  private version = 0;
  private disposed = false;
  private readonly active = new Map<
    string,
    { queryKey: string; requestGeneration?: number; close: () => void }
  >();

  /**
   * @param open opens the subscription for one request and returns its close function.
   * @param released called when a key is no longer requested at all (not when it is reopened or disposed).
   */
  constructor(
    private readonly open: (request: Request, isCurrent: () => boolean) => () => void,
    private readonly released: (key: string) => void = () => undefined,
  ) {}

  /** Opens, reopens or closes subscriptions so that they match `requests`. */
  sync(requests: readonly Request[]): void {
    if (this.disposed) {
      return;
    }
    const version = ++this.version;
    const wanted = new Map(requests.map((request) => [request.key, request]));
    const removed: Array<{ key: string; close: () => void; released: boolean }> = [];

    for (const [key, subscription] of this.active) {
      const request = wanted.get(key);
      if (
        request?.queryKey === subscription.queryKey &&
        request.requestGeneration === subscription.requestGeneration
      ) {
        continue;
      }
      this.active.delete(key);
      removed.push({ key, close: subscription.close, released: !request });
    }
    // Detach every affected operation before calling its teardown, which can reenter sync. The callbacks do not throw:
    // they only subscribe, unsubscribe or emit through RxJS 7, which reports consumer errors instead of throwing them.
    for (const operation of removed) {
      operation.close();
      if (operation.released && !this.active.has(operation.key)) {
        this.released(operation.key);
      }
    }
    for (const request of wanted.values()) {
      if (version !== this.version) {
        break;
      }
      if (this.active.has(request.key)) {
        continue;
      }
      const operation = {
        queryKey: request.queryKey,
        requestGeneration: request.requestGeneration,
        close: (): void => undefined,
      };
      // Install before opening: observables may emit synchronously and trigger reentrant sync/dispose.
      this.active.set(request.key, operation);
      const close = this.open(request, () => this.active.get(request.key) === operation);
      operation.close = close;
      // A reentrant sync or dispose during open replaced this entry: close what open just started.
      if (this.active.get(request.key) !== operation) {
        close();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.version += 1;
    const operations = [...this.active.values()];
    this.active.clear();
    for (const operation of operations) {
      operation.close();
    }
  }

  get openKeys(): string[] {
    return [...this.active.keys()];
  }
}
