export const HerdEnvironment = {
  LIVE: 'LIVE',
  PRACTICE: 'PRACTICE',
  SANDBOX: 'SANDBOX',
  LOCAL: 'LOCAL',
} as const;
export const HerdMode = {
  ACTIVE: 'ACTIVE',
  FLIGHT_PRACTICE: 'FLIGHT_PRACTICE',
  GROUND_PRACTICE: 'GROUND_PRACTICE',
  RANGING: 'RANGING',
  LEARNING: 'LEARNING',
} as const;
export type HerdEnvironment =
  (typeof HerdEnvironment)[keyof typeof HerdEnvironment] | (typeof HerdMode)[keyof typeof HerdMode];
