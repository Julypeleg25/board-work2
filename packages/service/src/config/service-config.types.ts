interface DatabaseConfig {
  readonly url: string;
  readonly poolMax: number;
  readonly acquireTimeoutMs: number;
  readonly statementTimeoutMs: number;
}

export interface ServiceConfig {
  readonly port: number;
  readonly database: DatabaseConfig;
}
