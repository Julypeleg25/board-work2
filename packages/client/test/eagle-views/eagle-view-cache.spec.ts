import { describe, expect, it } from 'vitest';
import {
  cachedEagleViewEntries,
  changedCachedEagleIds,
  createEagleViewCache,
  editEagleViewCache,
  getCachedEagleView,
  type CachedEagleView,
} from '../../src/eagle-views/eagle-view-cache';

const view = (version: string): CachedEagleView => ({ version, data: { version }, stale: false });

const manyIds = Array.from({ length: 10_000 }, (_, index) => `eagle-${index}`);

describe('eagle view cache', () => {
  it('finds a stored view by id and nothing for an unknown id', () => {
    const cache = createEagleViewCache({ '101': view('v1') });

    expect(getCachedEagleView(cache, '101')).toEqual(view('v1'));
    expect(getCachedEagleView(cache, '102')).toBeUndefined();
  });

  it('keeps every view apart, also when many ids share a bucket', () => {
    const cache = editEagleViewCache(createEagleViewCache(), manyIds, (id) => view(id));

    expect(manyIds.every((id) => getCachedEagleView(cache, id)?.version === id)).toBe(true);
    expect([...cachedEagleViewEntries(cache)]).toHaveLength(manyIds.length);
  });

  describe('editEagleViewCache', () => {
    const cache = createEagleViewCache({ '101': view('v1'), '102': view('v1') });

    it('adds, replaces and removes views without changing the given cache', () => {
      const editedCache = editEagleViewCache(cache, ['101', '102', '103'], (id, previous) =>
        id === '101' ? view('v2') : id === '102' ? undefined : (previous ?? view('new')),
      );

      expect(Object.fromEntries(cachedEagleViewEntries(editedCache))).toEqual({
        '101': view('v2'),
        '103': view('new'),
      });
      expect(getCachedEagleView(cache, '101')).toEqual(view('v1'));
      expect(getCachedEagleView(cache, '102')).toEqual(view('v1'));
    });

    it('returns the same cache when no view changed, so nothing re-renders', () => {
      expect(editEagleViewCache(cache, ['101', '404'], (_id, previous) => previous)).toBe(cache);
      expect(editEagleViewCache(cache, [], () => view('v2'))).toBe(cache);
    });

    it('passes the stored view to the edit', () => {
      const previousVersions: (string | undefined)[] = [];

      editEagleViewCache(cache, ['101', '404'], (_id, previous) => {
        previousVersions.push(previous?.version);

        return previous;
      });

      expect(previousVersions).toEqual(['v1', undefined]);
    });
  });

  describe('changedCachedEagleIds', () => {
    const before = editEagleViewCache(createEagleViewCache(), manyIds, (id) => view(id));

    it('reports nothing for the same cache', () => {
      expect([...changedCachedEagleIds(before, before)]).toEqual([]);
    });

    it('reports exactly the added, replaced and removed ids', () => {
      const after = editEagleViewCache(before, ['eagle-1', 'eagle-2', 'new'], (id) =>
        id === 'eagle-2' ? undefined : view('changed'),
      );

      expect([...changedCachedEagleIds(before, after)].sort()).toEqual(['eagle-1', 'eagle-2', 'new']);
    });
  });
});
