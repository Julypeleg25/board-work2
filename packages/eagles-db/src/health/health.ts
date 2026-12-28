import type { Check } from '../verify/verify.types';
import { HEALTH_STATUS, NOT_VERIFIED_CHECK } from './health.constants';
import type { Health } from './health.types';

export const createHealth = (realities: readonly string[]): Health => {
  const checksByReality = new Map<string, readonly Check[]>(
    realities.map((reality) => [reality, [NOT_VERIFIED_CHECK]]),
  );

  return {
    report: (reality, { checks }) => {
      checksByReality.set(reality, checks);
    },
    read: () => ({
      status: [...checksByReality.values()].every((checks) => checks.every((check) => check.passed))
        ? HEALTH_STATUS.ok
        : HEALTH_STATUS.failing,
      realities: Object.fromEntries(checksByReality),
    }),
  };
};
