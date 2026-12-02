/**
 * The async iterator behind one GraphQL subscription. It has a single reader: graphql-ws's for-await loop (through
 * graphql's `mapAsyncIterator`) reads the next update only after the previous one was sent.
 *
 * Subclasses own the pending updates and decide how new ones merge into them; a read takes everything pending or waits
 * for the next update. `close()`, reached through `return()` on client Complete or socket close, drops pending updates,
 * ends a waiting read with `done` and runs `onClose` exactly once. Updates are objects, so a zero count or empty
 * options are never mistaken for "nothing pending".
 */
export abstract class SubscriptionStream<Update extends object> implements AsyncIterableIterator<Update> {
  private resolveNextUpdate?: (result: IteratorResult<Update, undefined>) => void;

  private closed = false;

  constructor(private readonly onClose: () => void) {}

  /** Returns and removes the next queued update. */
  protected abstract getNextUpdate(): Update | undefined;

  protected abstract clearPendingUpdates(): void;

  /** Supplies an available update to a waiting next() call. */
  protected onUpdateAvailable(): void {
    const resolve = this.resolveNextUpdate;
    if (!resolve) return;

    const update = this.getNextUpdate();
    if (!update) return;

    this.resolveNextUpdate = undefined;
    resolve({ value: update, done: false });
  }

  async next(): Promise<IteratorResult<Update, undefined>> {
    if (this.closed) {
      return { value: undefined, done: true };
    }

    const update = this.getNextUpdate();

    if (update) {
      return { value: update, done: false };
    }

    return new Promise((resolve) => (this.resolveNextUpdate = resolve));
  }

  async return(): Promise<IteratorResult<Update, undefined>> {
    this.close();
    return { value: undefined, done: true };
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  close(): void {
    if (this.closed) return;

    this.closed = true;
    this.clearPendingUpdates();

    const resolve = this.resolveNextUpdate;
    this.resolveNextUpdate = undefined;

    resolve?.({ value: undefined, done: true });
    this.onClose();
  }
}
