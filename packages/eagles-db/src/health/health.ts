import type { Reality } from '../config/eagles-db-config.types';
import type { VerifyCheck } from '../verify/verify.types';
import { HEALTH_STATUS, NOT_VERIFIED_CHECK } from './health.constants';
import type { RealitiesHealth } from './health.types';

export const createRealitiesHealth = (realities: readonly Reality[]): RealitiesHealth => {
  const checksByReality = new Map<Reality, readonly VerifyCheck[]>(
    realities.map((reality) => [reality, [NOT_VERIFIED_CHECK]]),
  );

  return {
    setRealityChecks: (reality, checks) => {
      checksByReality.set(reality, checks);
    },
    getHealthReport: () => {
      const hasEveryCheckPassed = [...checksByReality.values()].every((checks) =>
        checks.every((check) => check.passed),
      );

      return {
        status: hasEveryCheckPassed ? HEALTH_STATUS.ok : HEALTH_STATUS.failing,
        realities: Object.fromEntries(checksByReality),
      };
    },
  };
};
