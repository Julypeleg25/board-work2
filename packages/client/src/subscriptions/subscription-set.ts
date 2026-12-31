export interface SubscriptionRequest {
  key: string;
  queryKey: string;
}

export class SubscriptionSet<Request extends SubscriptionRequest> {
  private readonly active = new Map<string, { queryKey: string; close: () => void }>();

  constructor(
    private readonly open: (request: Request) => () => void,
    private readonly released: (key: string) => void = () => undefined,
  ) {}

  sync(requests: readonly Request[]): void {
    const wanted = new Map(requests.map((request) => [request.key, request]));

    for (const [key, subscription] of this.active) {
      const request = wanted.get(key);
      if (request?.queryKey === subscription.queryKey) {
        continue;
      }
      this.active.delete(key);
      subscription.close();
      if (!request) {
        this.released(key);
      }
    }
    for (const request of wanted.values()) {
      if (!this.active.has(request.key)) {
        this.active.set(request.key, { queryKey: request.queryKey, close: this.open(request) });
      }
    }
  }

  dispose(): void {
    for (const subscription of this.active.values()) {
      subscription.close();
    }
    this.active.clear();
  }
}
