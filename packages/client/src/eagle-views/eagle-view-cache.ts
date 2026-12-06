export interface CachedEagleView {
  readonly version: string;
  readonly data: Record<string, unknown>;
  readonly stale: boolean;
  readonly failed?: boolean;
}

const CACHE_BUCKET_COUNT = 4096;
const FNV1A_OFFSET_BASIS = 2166136261;
const FNV1A_PRIME = 16777619;
type CacheBucket = Readonly<Record<string, CachedEagleView>>;
export interface EagleViewCache {
  readonly buckets: Readonly<Record<number, CacheBucket>>;
}

const bucketOf = (id: string): number => {
  let hash = FNV1A_OFFSET_BASIS;
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), FNV1A_PRIME);
  }
  return (hash >>> 0) % CACHE_BUCKET_COUNT;
};

export const getCachedEagleView = (cache: EagleViewCache, id: string): CachedEagleView | undefined =>
  cache.buckets[bucketOf(id)]?.[`$${id}`];

export function* cachedEagleViewEntries(cache: EagleViewCache): IterableIterator<[string, CachedEagleView]> {
  for (const bucket of Object.values(cache.buckets))
    for (const [key, value] of Object.entries(bucket)) yield [key.slice(1), value];
}

export function* changedCachedEagleIds(
  before: EagleViewCache,
  after: EagleViewCache,
): IterableIterator<string> {
  if (before === after) {
    return;
  }
  const buckets = new Set([...Object.keys(before.buckets), ...Object.keys(after.buckets)].map(Number));
  for (const index of buckets) {
    const previous = before.buckets[index];
    const current = after.buckets[index];
    if (previous === current) {
      continue;
    }
    const ids = new Set([...Object.keys(previous ?? {}), ...Object.keys(current ?? {})]);
    for (const id of ids)
      if (previous?.[id] !== current?.[id]) {
        yield id.slice(1);
      }
  }
}

export const editEagleViewCache = (
  cache: EagleViewCache,
  ids: Iterable<string>,
  edit: (id: string, previous: CachedEagleView | undefined) => CachedEagleView | undefined,
): EagleViewCache => {
  const buckets = { ...cache.buckets };
  const copied = new Map<number, Record<string, CachedEagleView>>();
  for (const id of ids) {
    const index = bucketOf(id);
    const key = `$${id}`;
    const previous = buckets[index]?.[key];
    const value = edit(id, previous);
    if (value === previous) {
      continue;
    }
    let bucket = copied.get(index);
    if (!bucket) {
      const dictionary: Record<string, CachedEagleView> = Object.create(null);
      bucket = Object.assign(dictionary, buckets[index]);
      copied.set(index, bucket);
      buckets[index] = bucket;
    }
    if (value === undefined) {
      delete bucket[key];
    } else {
      bucket[key] = value;
    }
  }
  return copied.size === 0 ? cache : { buckets };
};

export const createEagleViewCache = (
  entries: Readonly<Record<string, CachedEagleView>> = {},
): EagleViewCache => editEagleViewCache({ buckets: {} }, Object.keys(entries), (id) => entries[id]);
