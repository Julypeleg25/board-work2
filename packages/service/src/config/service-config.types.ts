import type { EagleRowSyncConfig } from '../database/eagle-row-sync/eagle-row-sync.types';
import type { DatabaseChangeMonitorConfig } from '../database/change-log/database-change-monitor.types';

export interface DatabaseConfig {
  readonly readUrl: string;
  readonly primaryUrl: string;
  readonly readPoolMax: number;
  readonly acquireTimeoutMs: number;
  readonly readStatementTimeoutMs: number;
  readonly changeMonitorStatementTimeoutMs: number;
}

export interface TransportConfig {
  readonly maxRequestSizeBytes: number;
}

export interface ServiceConfig {
  readonly host: string;
  readonly port: number;
  readonly database: DatabaseConfig;
  readonly transport: TransportConfig;
  readonly eagleRowSync: EagleRowSyncConfig;
  readonly databaseChangeMonitor: DatabaseChangeMonitorConfig;
}
