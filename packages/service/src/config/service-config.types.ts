interface DatabaseConfig {
  readonly url: string;
  readonly maxConnections: number;
  readonly acquireTimeoutMs: number;
  readonly statementTimeoutMs: number;
}

export interface ServiceConfig {
  readonly port: number;
  readonly database: DatabaseConfig;
}
