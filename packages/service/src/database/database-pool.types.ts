import type { Client } from 'pg';

export interface DatabasePoolConfig {
  readonly url: string;
  readonly maxConnections: number;
  readonly acquireTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly applicationName: string;
}

export type InitConnectionCallback = (error: Error | null, connection: Client) => void;
