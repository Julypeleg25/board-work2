import { createSelectorFactory, resultMemoize } from '@ngrx/store';

export const createEqualSelector = <Value>(isEqual: (left: Value, right: Value) => boolean) =>
  createSelectorFactory((projector) => resultMemoize(projector, isEqual));

export function shallowArrayEqual<Value>(left: readonly Value[], right: readonly Value[]): boolean {
  return (
    left === right || (left.length === right.length && left.every((value, index) => value === right[index]))
  );
}

export function setEqual<Value>(left: ReadonlySet<Value>, right: ReadonlySet<Value>): boolean {
  if (left === right) {
    return true;
  }
  if (left.size !== right.size) {
    return false;
  }
  for (const value of left)
    if (!right.has(value)) {
      return false;
    }
  return true;
}

const MAX_CACHED_SELECTORS_PER_KEY = 64;
export function selectorPerKey<Selector>(factory: (key: string) => Selector): (key: string) => Selector {
  const cache = new Map<string, Selector>();
  return (key) => {
    let selector = cache.get(key);
    if (selector === undefined) {
      selector = factory(key);
    }
    cache.delete(key);
    cache.set(key, selector);
    if (cache.size > MAX_CACHED_SELECTORS_PER_KEY) {
      const oldest = cache.keys().next();
      if (!oldest.done) {
        cache.delete(oldest.value);
      }
    }
    return selector;
  };
}

export const EMPTY: readonly never[] = Object.freeze([]);
