export interface DatabaseConfig {
  readonly readUrl: string;
  readonly primaryUrl: string;
  readonly readPoolMax: number;
  readonly acquireTimeoutMs: number;
  readonly readStatementTimeoutMs: number;
}

export interface ServiceConfig {
  readonly port: number;
  readonly database: DatabaseConfig;
}
