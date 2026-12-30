import type { Knex } from 'knex';
import type { Client } from 'pg';
import type { Reality } from '../config/eagles-db-config.types';

export interface DatabasePoolConfig {
  readonly url: string;
  readonly maxConnections: number;
  readonly acquireTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly applicationName: string;
}

export type InitConnectionCallback = (error: Error | null, connection: Client) => void;

export interface RealityDatabasePool {
  readonly reality: Reality;
  readonly pool: Knex;
}
