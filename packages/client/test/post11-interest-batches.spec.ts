import '@angular/compiler';
import { expect, it } from 'vitest';
import { EagleVersionSubscriptionSync, INTEREST_MUTATION_BATCH_REFS } from '../src/eagle-views/eagle-version-subscriptions';
import { createEagleViewCache } from '../src/eagle-views/eagle-view-cache';
import { initialEagleViewsState } from '../src/eagle-views/eagle-views.state';

it('replaces a large warm MAP viewport in bounded ordered mutations without exceeding admission', async () => {
  const population = 10_001;
  const oldIds = Array.from({ length: population }, (_, id) => `old${id}`);
  const newIds = Array.from({ length: population }, (_, id) => `new${id}`);
  const cache = {
    ...initialEagleViewsState,
    MAP: createEagleViewCache(
      Object.fromEntries([...oldIds, ...newIds].map((id) => [id, { token: 't', data: {}, stale: false }])),
    ),
  };
  const active = new Set<string>();
  const calls: { add: number; remove: number }[] = [];
  const sync = new EagleVersionSubscriptionSync(
    {
      fetchEagles: async () => {
        throw new Error('warm views must not fetch');
      },
      updateVersionSubscriptions: async (add, remove) => {
        expect(add.length + remove.length).toBeLessThanOrEqual(INTEREST_MUTATION_BATCH_REFS);
        for (const ref of remove) active.delete(ref.eagleId);
        for (const ref of add) active.add(ref.eagleId);
        expect(active.size).toBeLessThanOrEqual(population);
        calls.push({ add: add.length, remove: remove.length });
        return active.size;
      },
    },
    () => undefined,
  );
  const drain = async () => {
    for (let round = 0; round < 30; round++) await Promise.resolve();
  };
  try {
    sync.update(new Map([['MAP', new Set(oldIds)]]), cache);
    await drain();
    expect(active).toEqual(new Set(oldIds));
    sync.update(new Map([['MAP', new Set(newIds)]]), cache);
    await drain();
    expect(active).toEqual(new Set(newIds));
    expect(calls.length).toBeGreaterThan(3);
  } finally {
    sync.dispose();
  }
});
