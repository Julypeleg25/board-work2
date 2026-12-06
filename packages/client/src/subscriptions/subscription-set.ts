export interface SubscriptionRequest {
  key: string;
  queryKey: string;
  requestGeneration?: number;
}

export class SubscriptionSet<Request extends SubscriptionRequest> {
  private version = 0;
  private disposed = false;
  private readonly active = new Map<
    string,
    { queryKey: string; requestGeneration?: number; close: () => void }
  >();

  constructor(
    private readonly open: (request: Request, isCurrent: () => boolean) => () => void,
    private readonly released: (key: string) => void = () => undefined,
  ) {}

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
      this.active.set(request.key, operation);
      const close = this.open(request, () => this.active.get(request.key) === operation);
      operation.close = close;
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
