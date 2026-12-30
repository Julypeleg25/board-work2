import type { REALITIES } from './board-db-config.constants';

export type Reality = (typeof REALITIES)[number];

export interface RealityDatabaseConfig {
  readonly reality: Reality;
  readonly url: string;
}

export interface BoardDbConfig {
  readonly port: number;
  readonly realityDatabases: readonly RealityDatabaseConfig[];
  readonly changeLogRetentionMs: number;
  readonly migrationLockTimeoutMs: number;
  readonly eaglesPerBuildChunk: number;
}
