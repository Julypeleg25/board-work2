export interface DatabasePoolConfig {
  readonly url: string;
  readonly maxConnections: number;
  readonly acquireTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly applicationName: string;
  readonly shutdownSignal?: AbortSignal;
}
