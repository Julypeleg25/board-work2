import { subscriptionUpdateSentCountMetric } from '../../../common/metrics/metrics';

export abstract class SubscriptionStream<TUpdate extends object> implements AsyncIterableIterator<TUpdate> {
  private resolveNextUpdate?: (result: IteratorResult<TUpdate, undefined>) => void;

  private isClosed = false;

  constructor(
    private readonly updateKind: string,
    private readonly onClose: () => void,
  ) {}

  protected abstract getNextUpdate(): TUpdate | undefined;

  protected onUpdateAvailable(): void {
    const resolveNextUpdate = this.resolveNextUpdate;
    if (!resolveNextUpdate) return;

    const update = this.takeNextUpdate();
    if (update === undefined) return;

    this.resolveNextUpdate = undefined;
    resolveNextUpdate({ value: update, done: false });
  }

  async next(): Promise<IteratorResult<TUpdate, undefined>> {
    if (this.isClosed) {
      return { value: undefined, done: true };
    }

    const update = this.takeNextUpdate();

    if (update !== undefined) {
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

    const resolveNextUpdate = this.resolveNextUpdate;
    this.resolveNextUpdate = undefined;

    resolveNextUpdate?.({ value: undefined, done: true });
    this.onClose();
  }

  private takeNextUpdate(): TUpdate | undefined {
    const update = this.getNextUpdate();

    if (update !== undefined) subscriptionUpdateSentCountMetric.inc({ kind: this.updateKind });

    return update;
  }
}
