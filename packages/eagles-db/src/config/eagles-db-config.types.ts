import type { REALITIES } from './eagles-db-config.constants';

export type Reality = (typeof REALITIES)[number];

export interface RealityDatabaseConfig {
  readonly reality: Reality;
  readonly url: string;
}

export interface EaglesDbConfig {
  readonly port: number;
  readonly realityDatabases: readonly RealityDatabaseConfig[];
  readonly changeLogRetentionHours: number;
}
