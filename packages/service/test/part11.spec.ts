import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntityVersionSubscriptionRegistry, EntityVersionReadResult } from '../src/eagles/entities/entity-version-subscriptions';

afterEach(() => vi.useRealTimers());
describe('Part 11 token publication coverage', () => {
  it('withholds an unlabeled intermediate token and publishes only after the newer required fence', async () => {
    vi.useFakeTimers();
    const fence = (lsn: bigint) => ({ lineage: 'L', lsn, xmax: 0n, observedOnStandby: false });
    let finish!: (read: EntityVersionReadResult) => void;
    const tokens = vi.fn(
      () =>
        new Promise<EntityVersionReadResult>((resolve) => {
          finish = resolve;
        }),
    );
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 1, maxPerConnection: { ROW: 2, CARD: 2, MAP: 2 } },
      { latestRequiredReadVisibility: () => fence(1n), readEntityVersions: tokens },
    );
    const push = vi.fn();
    const socket = {};
    registry.connect(socket, push);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: '1', view: 'MAP', token: 'old' }], []);
    await vi.advanceTimersByTimeAsync(0);
    registry.onEntityDataChanged(['1'], fence(20n), ['MAP']);
    finish({ entityVersions: new Map([['1', 'intermediate']]), databaseSourceId: 'L', lsn: 10n, snapshotVisibilityUpperBound: fence(11n) });
    await vi.advanceTimersByTimeAsync(0);
    expect(push).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tokens).toHaveBeenCalledTimes(2);
    finish({ entityVersions: new Map([['1', 'current']]), databaseSourceId: 'L', lsn: 20n, snapshotVisibilityUpperBound: fence(21n) });
    await vi.advanceTimersByTimeAsync(0);
    expect(push).toHaveBeenCalledExactlyOnceWith([{ eagleId: '1', view: 'MAP', token: 'current' }]);
    registry.dispose();
  });
});
