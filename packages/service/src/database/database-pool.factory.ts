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
  readonly shutdownSignal?: AbortSignal;
}

type InitConnectionCallback = (error: Error | null, connection: Client) => void;

const initializeConnection = (
  connection: Client,
  poolConfig: DatabasePoolConfig,
  done: InitConnectionCallback,
): void => {
  const rejectConnection = (error: Error): void => {
    void connection.end();
    done(error, connection);
  };

  const { shutdownSignal } = poolConfig;

  if (shutdownSignal) {
    const disconnectOnShutdown = () => void connection.end();
    shutdownSignal.addEventListener('abort', disconnectOnShutdown, { once: true });
    connection.once('end', () => shutdownSignal.removeEventListener('abort', disconnectOnShutdown));
    if (shutdownSignal.aborted) {
      rejectConnection(new Error('Database pool is shutting down'));

      return;
    }
  }

  connection.query(
    `SELECT set_config('jit', 'off', false), set_config('work_mem', $1, false),
            set_config('client_connection_check_interval', $2, false)`,
    [WORK_MEM, `${CLIENT_CONNECTION_CHECK_INTERVAL_MS}ms`],
    (error) => {
      if (error) {
        rejectConnection(error);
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
      afterCreate: (connection: Client, done: InitConnectionCallback) =>
        initializeConnection(connection, poolConfig, done),
    },
    acquireConnectionTimeout: poolConfig.acquireTimeoutMs,
  });
