import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntityVersionSubscriptionRegistry, EntitySubscriptionCapacityError } from '../src/eagles/entities/entity-version-subscriptions';

afterEach(() => vi.useRealTimers());
describe('Part 7 atomic interest deltas', () => {
  it('keeps both indexes and byte accounting unchanged on a cross-view refusal', () => {
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 1000, maxPerConnection: { ROW: 5, CARD: 5, MAP: 5 }, maxEdges: 2 },
      {
        latestRequiredReadVisibility: () => undefined,
        readEntityVersions: async () => {
          throw new Error('not run');
        },
      },
    );
    const socket = {};
    registry.connect(socket, () => true);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'one', view: 'MAP', token: 't' }], []);
    const bytes = registry.subscriptionBytes;
    expect(() =>
      registry.updateSubscribedEntityIds(
        socket,
        [
          { eagleId: 'two', view: 'ROW' },
          { eagleId: 'three', view: 'CARD' },
          { eagleId: 'four', view: 'MAP' },
        ],
        [{ eagleId: 'one', view: 'MAP' }],
      ),
    ).toThrow(EntitySubscriptionCapacityError);
    expect(registry.subscriptionBytes).toBe(bytes);
    expect(registry.subscriptionEdges).toBe(1);
    registry.disconnect(socket);
    expect(registry.subscriptionEdges).toBe(0);
    expect(registry.subscriptionBytes).toBe(0);
    registry.dispose();
  });

  it('deduplicates a replace delta and delivers its changed token to exactly the retained recipients', async () => {
    vi.useFakeTimers();
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 1, maxPerConnection: { ROW: 5, CARD: 5, MAP: 5 }, maxEdges: 2 },
      {
        latestRequiredReadVisibility: () => undefined,
        readEntityVersions: async () => ({
          entityVersions: new Map([['one', 'server']]),
          databaseSourceId: 'L',
          lsn: 1n,
          snapshotVisibilityUpperBound: { databaseSourceId: 'L', lsn: 1n, xmax: 0n, observedOnStandby: false },
        }),
      },
    );
    const a = {},
      b = {};
    const pushA = vi.fn(),
      pushB = vi.fn();
    registry.connect(a, pushA);
    registry.connect(b, pushB);
    registry.updateSubscribedEntityIds(a, [{ eagleId: 'one', view: 'MAP', token: 'server' }], []);
    registry.updateSubscribedEntityIds(b, [{ eagleId: 'one', view: 'MAP', token: 'server' }], []);
    await vi.advanceTimersByTimeAsync(0);
    const bytes = registry.subscriptionBytes;
    registry.updateSubscribedEntityIds(
      a,
      [
        { eagleId: 'one', view: 'MAP', token: 'x'.repeat(200) },
        { eagleId: 'one', view: 'MAP', token: 'ignored-duplicate' },
      ],
      [
        { eagleId: 'one', view: 'MAP' },
        { eagleId: 'one', view: 'MAP' },
      ],
    );
    expect(registry.subscriptionEdges).toBe(2);
    expect(registry.subscriptionBytes).toBe(bytes + 2 * (200 - 64));
    await vi.advanceTimersByTimeAsync(1);
    expect(pushA).toHaveBeenCalledExactlyOnceWith([{ eagleId: 'one', view: 'MAP', token: 'server' }]);
    expect(pushB).not.toHaveBeenCalled();
    registry.disconnect(a);
    registry.disconnect(b);
    expect(registry.subscriptionBytes).toBe(0);
    expect(registry.subscriptionEdges).toBe(0);
    registry.dispose();
  });
});
