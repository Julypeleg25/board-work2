import type { Check, VerifyResult } from '../verify/verify.types';
import type { HEALTH_STATUS } from './health.constants';

export type HealthStatus = (typeof HEALTH_STATUS)[keyof typeof HEALTH_STATUS];

export interface HealthReport {
  readonly status: HealthStatus;
  readonly realities: Readonly<Record<string, readonly Check[]>>;
}

export interface Health {
  readonly report: (reality: string, result: VerifyResult) => void;
  readonly read: () => HealthReport;
}
