import { afterEach, describe, expect, it, vi } from 'vitest';
import { StartupDatabaseSourceGuard } from '../src/consistency/database-source-guard';

afterEach(() => vi.useRealTimers());

describe('lineage notification ownership', () => {
  it('continues authority polling and listener delivery when the diagnostic reporter throws', async () => {
    vi.useFakeTimers();
    const authorityError = new Error('authority unavailable');
    const read = vi.fn().mockRejectedValueOnce(authorityError).mockResolvedValue({
      standby: false,
      lsn: 1n,
      systemId: 'S',
      timeline: 1,
      serverAddress: null,
    });
    const reportFailure = vi.fn(() => {
      throw new Error('diagnostic unavailable');
    });
    const guard = new StartupDatabaseSourceGuard(read, 100, undefined, 1000, reportFailure);
    const notificationError = new Error('owner unavailable');
    const listener = vi.fn().mockImplementationOnce(() => {
      throw notificationError;
    });
    const other = vi.fn();
    guard.onVerificationAvailabilityChange(listener);
    guard.onVerificationAvailabilityChange(other);
    try {
      await guard.start();
      expect(reportFailure).toHaveBeenCalledWith(authorityError);
      expect(reportFailure).toHaveBeenCalledWith(notificationError);
      expect(guard.acceptedDatabaseSourceId).toBeUndefined();
      expect(other).toHaveBeenCalledWith(false);
      await vi.advanceTimersByTimeAsync(100);
      expect(read).toHaveBeenCalledTimes(2);
      expect(guard.isVerificationCurrent()).toBe(true);
      expect(other).toHaveBeenCalledWith(true);
    } finally {
      guard.stop();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries a failed trust listener while notifying the other owners', async () => {
    vi.useFakeTimers();
    const guard = new StartupDatabaseSourceGuard(
      async () => ({
        standby: false,
        lsn: 1n,
        systemId: 'S',
        timeline: 1,
        serverAddress: null,
      }),
      100,
    );
    const failed = vi.fn().mockImplementationOnce(() => {
      throw new Error('trust callback failed');
    });
    const other = vi.fn();
    guard.onVerificationAvailabilityChange(failed);
    guard.onVerificationAvailabilityChange(other);
    try {
      await guard.start();
      expect(other).toHaveBeenCalledWith(true);
      await vi.advanceTimersByTimeAsync(100);
      expect(failed).toHaveBeenCalledTimes(2);
      expect(other).toHaveBeenLastCalledWith(true);
      expect(other.mock.calls.length).toBeGreaterThan(1);
      expect(guard.isVerificationCurrent()).toBe(true);
    } finally {
      guard.stop();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not create polling timers if stopped during its initial authority read', async () => {
    vi.useFakeTimers();
    let complete: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const read = vi.fn(async () => {
      await held;
      return { standby: false, lsn: 1n, systemId: 'S', timeline: 1, serverAddress: null };
    });
    const guard = new StartupDatabaseSourceGuard(read, 100);
    const listener = vi.fn();
    guard.onVerificationAvailabilityChange(listener);
    const starting = guard.start();
    guard.stop();
    complete();
    await starting;
    expect(guard.acceptedDatabaseSourceId).toBeUndefined();
    expect(guard.isVerificationCurrent()).toBe(false);
    expect(
      guard.checkDatabaseSource({ standby: false, lsn: 1n, systemId: 'S', timeline: 1, serverAddress: null }),
    ).toBe('rejected');
    expect(listener).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([1, 2])(
    'ignores a scheduled authority read completing on timeline %s after stop',
    async (timeline) => {
      vi.useFakeTimers();
      const initial = { standby: false, lsn: 1n, systemId: 'S', timeline: 1, serverAddress: null };
      let complete!: (state: typeof initial) => void;
      const held = new Promise<typeof initial>((resolve) => {
        complete = resolve;
      });
      const read = vi.fn().mockResolvedValueOnce(initial).mockReturnValueOnce(held);
      const divergence = vi.fn();
      const guard = new StartupDatabaseSourceGuard(read, 100, divergence);
      const listener = vi.fn();
      guard.onVerificationAvailabilityChange(listener);
      await guard.start();
      await vi.advanceTimersByTimeAsync(100);
      expect(read).toHaveBeenCalledTimes(2);
      const notifications = listener.mock.calls.length;
      guard.stop();
      expect(guard.isVerificationCurrent()).toBe(false);
      complete({ ...initial, timeline });
      await vi.advanceTimersByTimeAsync(1000);
      expect(guard.acceptedDatabaseSourceId).toBe('S/1');
      expect(guard.isVerificationCurrent()).toBe(false);
      expect(guard.checkDatabaseSource(initial)).toBe('rejected');
      expect(listener).toHaveBeenCalledTimes(notifications);
      expect(divergence).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('retains pinned identity across an expired authority check and recovers on the same source', async () => {
    vi.useFakeTimers();
    const state = { standby: false, lsn: 1n, systemId: 'S', timeline: 1, serverAddress: null };
    let unavailable = false;
    const guard = new StartupDatabaseSourceGuard(
      async () => {
        if (unavailable) throw new Error('authority unavailable');
        return state;
      },
      100,
      undefined,
      200,
    );
    const listener = vi.fn();
    guard.onVerificationAvailabilityChange(listener);
    try {
      await guard.start();
      unavailable = true;
      await vi.advanceTimersByTimeAsync(500);
      expect(guard.acceptedDatabaseSourceId).toBe('S/1');
      expect(guard.checkDatabaseSource(state)).toBe('rejected');
      expect(listener).toHaveBeenLastCalledWith(false);
      unavailable = false;
      await vi.advanceTimersByTimeAsync(100);
      expect(guard.checkDatabaseSource(state)).toBe('accepted');
      expect(listener).toHaveBeenLastCalledWith(true);
    } finally {
      guard.stop();
    }
  });
});
