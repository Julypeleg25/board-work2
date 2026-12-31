export const EagleView = { ROW: 'ROW', CARD: 'CARD', MAP: 'MAP' } as const;
export type EagleView = (typeof EagleView)[keyof typeof EagleView];
