export const HEALTH_STATUS = {
  ok: 'ok',
  failing: 'failing',
} as const;

export const NOT_VERIFIED_CHECK = {
  name: 'the database was verified',
  passed: false,
  detail: 'not yet',
} as const;
