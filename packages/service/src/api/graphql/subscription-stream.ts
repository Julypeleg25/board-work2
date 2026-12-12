import { subscriptionUpdateSentCountMetric } from '../../common/metrics/metrics';

export abstract class SubscriptionStream<TUpdate extends object> implements AsyncIterableIterator<TUpdate> {
  private resolveNextUpdate?: (result: IteratorResult<TUpdate, undefined>) => void;

  private isClosed = false;

  constructor(
    private readonly updateKind: string,
    private readonly onClose: () => void,
  ) {}

  protected abstract getNextUpdate(): TUpdate | undefined;

  protected abstract clearPendingUpdates(): void;

  protected onUpdateAvailable(): void {
    const resolveNextUpdate = this.resolveNextUpdate;
    if (!resolveNextUpdate) return;

    this.resolveNextUpdate = undefined;
    subscriptionUpdateSentCountMetric.inc({ kind: this.updateKind });
    resolveNextUpdate({ value: this.getNextUpdate()!, done: false });
  }

  async next(): Promise<IteratorResult<TUpdate, undefined>> {
    if (this.isClosed) {
      return { value: undefined, done: true };
    }

    const update = this.getNextUpdate();

    if (update) {
      subscriptionUpdateSentCountMetric.inc({ kind: this.updateKind });

      return { value: update, done: false };
    }

    return new Promise((resolve) => (this.resolveNextUpdate = resolve));
  }

  async return(): Promise<IteratorResult<TUpdate, undefined>> {
    this.close();
    return { value: undefined, done: true };
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  close(): void {
    if (this.isClosed) return;

    this.isClosed = true;
    this.clearPendingUpdates();

    const resolveNextUpdate = this.resolveNextUpdate;
    this.resolveNextUpdate = undefined;

    resolveNextUpdate?.({ value: undefined, done: true });
    this.onClose();
  }
}
