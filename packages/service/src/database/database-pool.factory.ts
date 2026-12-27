import knex, { type Knex } from 'knex';
import type { Client } from 'pg';
import {
  CLIENT_CONNECTION_CHECK_INTERVAL_MS,
  IDLE_TRANSACTION_TIMEOUT_MS,
  WORK_MEM,
} from './database-pool.constants';

interface DatabasePoolConfig {
  readonly url: string;
  readonly maxConnections: number;
  readonly acquireTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly applicationName: string;
}

type InitConnectionCallback = (error: Error | null, connection: Client) => void;

const initializeConnection = (connection: Client, done: InitConnectionCallback): void => {
  connection.query(
    `SELECT set_config('jit', 'off', false), set_config('work_mem', $1, false),
            set_config('client_connection_check_interval', $2, false)`,
    [WORK_MEM, `${CLIENT_CONNECTION_CHECK_INTERVAL_MS}ms`],
    (error) => {
      if (error) {
        void connection.end();
        done(error, connection);
        return;
      }

      done(null, connection);
    },
  );
};

export const createDatabasePool = (poolConfig: DatabasePoolConfig): Knex =>
  knex({
    client: 'pg',
    version: '14',
    connection: {
      connectionString: poolConfig.url,
      application_name: poolConfig.applicationName,
      statement_timeout: poolConfig.statementTimeoutMs,
      connectionTimeoutMillis: poolConfig.acquireTimeoutMs,
      keepAlive: true,
      idle_in_transaction_session_timeout: IDLE_TRANSACTION_TIMEOUT_MS,
    },
    pool: {
      min: 0,
      max: poolConfig.maxConnections,
      afterCreate: initializeConnection,
    },
    acquireConnectionTimeout: poolConfig.acquireTimeoutMs,
  });
