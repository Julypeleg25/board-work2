import { createSelectorFactory, resultMemoize } from '@ngrx/store';

export const createEqualSelector = <Value>(isEqual: (left: Value, right: Value) => boolean) =>
  createSelectorFactory((projector) => resultMemoize(projector, isEqual));

export function shallowArrayEqual<Value>(left: readonly Value[], right: readonly Value[]): boolean {
  return (
    left === right || (left.length === right.length && left.every((value, index) => value === right[index]))
  );
}

export function selectorPerKey<Selector>(factory: (key: string) => Selector): (key: string) => Selector {
  const cache = new Map<string, Selector>();
  return (key) => {
    let selector = cache.get(key);
    if (selector === undefined) {
      selector = factory(key);
      cache.set(key, selector);
    }
    return selector;
  };
}

export const EMPTY: readonly never[] = Object.freeze([]);
