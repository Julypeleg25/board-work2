import type { Reality } from '../config/eagles-db-config.types';
import type { VerifyCheck } from '../verify/verify.types';
import type { HEALTH_STATUS } from './health.constants';

export type HealthStatus = (typeof HEALTH_STATUS)[keyof typeof HEALTH_STATUS];

export interface HealthReport {
  readonly status: HealthStatus;
  readonly realities: Readonly<Partial<Record<Reality, readonly VerifyCheck[]>>>;
}

export interface RealitiesHealth {
  readonly setRealityChecks: (reality: Reality, checks: readonly VerifyCheck[]) => void;
  readonly getHealthReport: () => HealthReport;
}
