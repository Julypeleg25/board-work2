import { describe, expect, it, vi } from 'vitest';
import { loadServiceConfig, MAX_TIMER_DELAY_MS } from '../src/config/service-config';
import { DatabaseModule } from '../src/database/db-connection-factory';

describe('configuration resource bounds', () => {
  it.each([
    'HERD_DRAIN_MS',
    'HERD_IDLE_TTL_MS',
    'HERD_RETRY_MAX_MS',
    'HERD_REPAIR_INTERVAL_MS',
    'HERD_INTEREST_MIN_GAP_MS',
    'HERD_FENCE_MAX_WAIT_MS',
    'HERD_OPTIONS_MIN_REFRESH_MS',
    'HERD_PG_STATEMENT_TIMEOUT_MS',
  ])('rejects %s when Node would replace the requested timer with a 1ms timeout', (setting) => {
    expect(() => loadServiceConfig({ [setting]: String(MAX_TIMER_DELAY_MS + 1) })).toThrow();
  });
  it('rejects imprecise numeric resource limits and preserves zero-valued optional policy', () => {
    expect(() => loadServiceConfig({ HERD_RESULT_BUDGET_BYTES: '9007199254740992' })).toThrow();
    expect(loadServiceConfig({ HERD_DRAIN_MS: '0' }).drainMs).toBe(0);
    expect(loadServiceConfig({ HERD_REPAIR_ENABLED: 'false' }).boardDataUpdates.enabled).toBe(false);
  });
  it('waits for every distinct database pool even when one pool fails to close', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const replica = { destroy: vi.fn(() => held) };
    const error = new Error('feed pool close failed');
    const feed = {
      destroy: vi.fn(async () => {
        throw error;
      }),
    };
    let settled = false;
    const closing = DatabaseModule.prototype.onApplicationShutdown
      .call({ replica, primary: replica, feed })
      .catch((failure) => {
        settled = true;
        return failure;
      });
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(settled).toBe(false);
    release();
    expect(await closing).toMatchObject({ errors: [error] });
    expect(replica.destroy).toHaveBeenCalledOnce();
    expect(feed.destroy).toHaveBeenCalledOnce();
  });

  it('attempts the remaining pools when one driver throws synchronously during shutdown', async () => {
    const error = new Error('driver destroy failed');
    const replica = {
      destroy: vi.fn(() => {
        throw error;
      }),
    };
    const primary = { destroy: vi.fn(async () => undefined) };
    const feed = { destroy: vi.fn(async () => undefined) };
    await expect(
      DatabaseModule.prototype.onApplicationShutdown.call({ replica, primary, feed }),
    ).rejects.toMatchObject({ errors: [error] });
    expect(replica.destroy).toHaveBeenCalledOnce();
    expect(primary.destroy).toHaveBeenCalledOnce();
    expect(feed.destroy).toHaveBeenCalledOnce();
  });
});
