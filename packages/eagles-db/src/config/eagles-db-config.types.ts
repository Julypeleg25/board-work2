import type { REALITIES } from './eagles-db-config.constants';

export type Reality = (typeof REALITIES)[number];

export interface RealityConfig {
  readonly reality: Reality;
  readonly primaryUrl: string;
}

export interface EaglesDbConfig {
  readonly realities: readonly RealityConfig[];
  readonly port: number;
  readonly changeLogRetentionHours: number;
}
