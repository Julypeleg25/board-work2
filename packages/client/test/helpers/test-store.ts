import type { Action, ActionReducer } from '@ngrx/store';
import { BehaviorSubject, distinctUntilChanged, map, type Observable } from 'rxjs';
import {
  boardsFeature,
  connectionFeature,
  eagleViewportsFeature,
  eagleViewsFeature,
  filterOptionsFeature,
  filterOptionsPanelsFeature,
  missingEagleViewsFeature,
  savedBoardsFeature,
} from '../../src';

type StoreState = Record<string, unknown>;

type StateSelector<Value> = (state: StoreState) => Value;

export interface TestStore {
  dispatch(action: Action): void;
  select<Value>(selector: StateSelector<Value>): Observable<Value>;
  read<Value>(selector: StateSelector<Value>): Value;
}

const FEATURES = [
  boardsFeature,
  savedBoardsFeature,
  filterOptionsFeature,
  filterOptionsPanelsFeature,
  eagleViewsFeature,
  eagleViewportsFeature,
  missingEagleViewsFeature,
  connectionFeature,
];

export const createTestStore = (): TestStore => {
  const reducers = FEATURES.map(
    ({ name, reducer }) => [name, reducer as ActionReducer<unknown, Action>] as const,
  );
  const reduce = (state: StoreState, action: Action): StoreState =>
    Object.fromEntries(reducers.map(([name, reducer]) => [name, reducer(state[name], action)]));
  const state$ = new BehaviorSubject<StoreState>(reduce({}, { type: '@test/init' }));

  return {
    dispatch: (action) => state$.next(reduce(state$.value, action)),
    select: (selector) => state$.pipe(map(selector), distinctUntilChanged()),
    read: (selector) => selector(state$.value),
  };
};
