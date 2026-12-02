import type { Sort } from './models/board-query';

/** `moose.isBlocked` states: text 'false', text 'true', NULL. */
export const BlockedState = { NOT_BLOCKED: 'NOT_BLOCKED', BLOCKED: 'BLOCKED', EMPTY: 'EMPTY' } as const;
export type BlockedState = (typeof BlockedState)[keyof typeof BlockedState];

/** The order a board has when it sets none (the Herd board's default). */
export const DEFAULT_SORT: Readonly<Sort> = Object.freeze({ field: 'EAGLE_ID', direction: 'ASC' });

/** Id of the implicit root of every board tree. */
export const ROOT_GROUP_ID = '';
