import type { Client } from 'pg';

/** Pool and session settings; the timeouts cover separate boundaries, not a whole-query deadline. */
export interface DatabasePoolConfig {
  readonly url: string;
  readonly maxConnections: number;
  /** Maximum wait for a pooled connection; also bounds establishing and initializing a new one. */
  readonly acquireTimeoutMs: number;
  /** PostgreSQL server-side limit for each statement. */
  readonly statementTimeoutMs: number;
  /** Identifies the pool's workload in PostgreSQL monitoring (`pg_stat_activity.application_name`). */
  readonly applicationName: string;
  /** Disconnect this pool's connections when the application requests shutdown. */
  readonly shutdownSignal?: AbortSignal;
}

/** Knex's `afterCreate` completion: an error keeps the new connection out of the pool. */
export type ConnectionCreatedCallback = (error: Error | null, connection: Client) => void;
