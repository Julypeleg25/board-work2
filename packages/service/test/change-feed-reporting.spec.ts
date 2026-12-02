import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChangeJournalReader, type ChangeJournalDatabase } from '../src/change-journal/change-journal-reader';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('change feed diagnostic ownership', () => {
  it('preserves exponential retry timing and jitter up to the maximum delay', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const transaction = vi.fn(async () => {
      throw new Error('source unavailable');
    });
    const feed = new ChangeJournalReader({ transaction }, { pollMs: 100, pageSize: 10 });
    try {
      feed.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(transaction).toHaveBeenCalledTimes(1);
      for (let failures = 1; failures <= 20; failures += 1) {
        const delay = Math.min(30_000, 100 * 2 ** failures) * 0.5;
        await vi.advanceTimersByTimeAsync(delay - 1);
        expect(transaction).toHaveBeenCalledTimes(failures);
        await vi.advanceTimersByTimeAsync(1);
        expect(transaction).toHaveBeenCalledTimes(failures + 1);
      }
    } finally {
      await feed.stop();
    }
    expect(vi.getTimerCount()).toBe(0);
  });
  it('continues after source and listener failures even when reporting those failures throws', async () => {
    let reads = 0;
    const sourceError = new Error('source unavailable');
    const database: ChangeJournalDatabase = {
      transaction: async () => {
        reads += 1;
        throw sourceError;
      },
    };
    const reportError = vi.fn(() => {
      throw new Error('diagnostic unavailable');
    });
    const feed = new ChangeJournalReader(database, { pollMs: 100, pageSize: 100 }, Date.now, reportError);
    const failedOwner = vi.fn().mockImplementationOnce(() => {
      throw new Error('transition owner unavailable');
    });
    feed.onTransition(failedOwner);
    const otherOwner = vi.fn();
    feed.onTransition(otherOwner);
    await expect(feed.poll()).resolves.toBeUndefined();
    expect(feed.snapshot().inProgress).toBe(false);
    expect(otherOwner).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'FRESHNESS_CHANGED',
        snapshot: expect.objectContaining({ available: false }),
      }),
    );
    expect(reportError).toHaveBeenCalledWith(sourceError);
    expect(feed.healthReport().lastError).toBe(sourceError.message);
    expect(feed.requiresReconciliation()).toBe(true);
    await expect(feed.poll()).resolves.toBeUndefined();
    expect(reads).toBe(2);
    expect(feed.snapshot().inProgress).toBe(false);
    expect(failedOwner.mock.calls.filter(([transition]) => transition.reason === 'POLL_FAILED')).toHaveLength(
      3,
    );
    expect(
      otherOwner.mock.calls.filter(([transition]) => transition.reason === 'FRESHNESS_CHANGED'),
    ).toHaveLength(1);
  });
});
