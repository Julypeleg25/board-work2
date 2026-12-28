export const BlockedState = { NOT_BLOCKED: 'NOT_BLOCKED', BLOCKED: 'BLOCKED', EMPTY: 'EMPTY' } as const;
export type BlockedState = (typeof BlockedState)[keyof typeof BlockedState];
