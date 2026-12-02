/**
 * The three renderer views the client keeps per eagle (row, card, map).
 * The service fetches one EagleEntity and watches one version per ID; these are not service view contracts.
 */
export const EagleView = { ROW: 'ROW', CARD: 'CARD', MAP: 'MAP' } as const;
export type EagleView = (typeof EagleView)[keyof typeof EagleView];
