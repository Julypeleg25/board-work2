/**
 * The async iterator behind one GraphQL subscription. It has a single reader: graphql-ws's for-await loop (through
 * graphql's `mapAsyncIterator`) reads the next update only after the previous one was sent.
 *
 * Subclasses own the pending updates and decide how new ones merge into them; a read takes everything pending or waits
 * for the next update. `close()`, reached through `return()` on client Complete or socket close, drops pending updates,
 * ends a waiting read with `done` and runs `onClose` exactly once. Updates are objects, so a zero count or empty
 * options are never mistaken for "nothing pending".
 */
export abstract class SubscriptionStream<TUpdate extends object> implements AsyncIterableIterator<TUpdate> {
  private resolveNextUpdate?: (result: IteratorResult<TUpdate, undefined>) => void;

  private isClosed = false;

  constructor(private readonly onClose: () => void) {}

  /** Returns and removes the next queued update. */
  protected abstract getNextUpdate(): TUpdate | undefined;

  protected abstract clearPendingUpdates(): void;

  /** Supplies an available update to a waiting next() call. */
  protected onUpdateAvailable(): void {
    const resolveNextUpdate = this.resolveNextUpdate;
    if (!resolveNextUpdate) return;

    const update = this.getNextUpdate();
    if (!update) return;

    this.resolveNextUpdate = undefined;
    resolveNextUpdate({ value: update, done: false });
  }

  async next(): Promise<IteratorResult<TUpdate, undefined>> {
    if (this.isClosed) {
      return { value: undefined, done: true };
    }

    const update = this.getNextUpdate();

    if (update) {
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
