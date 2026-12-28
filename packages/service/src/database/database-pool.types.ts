import type { Client } from 'pg';
import type { DatabaseConfig } from '../config/service-config.types';

export interface DatabasePoolConfig extends DatabaseConfig {
  readonly applicationName: string;
}

export type InitConnectionCallback = (error: Error | null, connection: Client) => void;
