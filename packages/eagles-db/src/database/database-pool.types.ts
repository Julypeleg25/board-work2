import type { Knex } from 'knex';
import type { Client } from 'pg';
import type { Reality } from '../config/eagles-db-config.types';

export type ConnectionInitializedCallback = (error: Error | null, connection: Client) => void;

export interface RealityDatabasePool {
  readonly reality: Reality;
  readonly pool: Knex;
}
