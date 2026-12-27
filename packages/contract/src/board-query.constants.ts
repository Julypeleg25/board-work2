import { SortDirection, SortOption } from './board-options.constants';
import type { Sort } from './models/board-query';

export const BlockedState = { NOT_BLOCKED: 'NOT_BLOCKED', BLOCKED: 'BLOCKED', EMPTY: 'EMPTY' } as const;
export type BlockedState = (typeof BlockedState)[keyof typeof BlockedState];

export const DEFAULT_SORT: Readonly<Sort> = Object.freeze({
  field: SortOption.EAGLE_ID,
  direction: SortDirection.ASC,
});

export const ROOT_GROUP_ID = '';
