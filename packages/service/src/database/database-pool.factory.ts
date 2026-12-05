import knex, { type Knex } from 'knex';
import type { Client } from 'pg';
import {
  CLIENT_CONNECTION_CHECK_INTERVAL_MS,
  IDLE_TRANSACTION_TIMEOUT_MS,
  WORK_MEM,
} from './database-pool.constants';
import type { DatabasePoolConfig } from './database-pool.types';

type InitConnectionCallback = (error: Error | null, connection: Client) => void;

/**
 * Applies the session settings before Knex admits a new physical connection to the pool, and lets the pool's
 * shutdown signal disconnect it. On failure the connection is disconnected here: Knex does not dispose a raw
 * connection whose `afterCreate` failed. `done` is called exactly once, from the settings query or the shutdown check.
 */
const initializeConnection = (
  connection: Client,
  poolConfig: DatabasePoolConfig,
  done: InitConnectionCallback,
): void => {
  // Initialization is still pool acquisition, not leased work: a stalled socket is disconnected after the acquisition
  // limit, which fails the settings query below, so the pool never waits on a connection it will not admit.
  const initTimer = setTimeout(() => void connection.end(), poolConfig.acquireTimeoutMs);
  const rejectConnection = (error: Error): void => {
    clearTimeout(initTimer);
    void connection.end();
    done(error, connection);
  };

  const { shutdownSignal } = poolConfig;

  if (shutdownSignal) {
    const disconnectOnShutdown = () => void connection.end();
    shutdownSignal.addEventListener('abort', disconnectOnShutdown, { once: true });
    connection.once('end', () => shutdownSignal.removeEventListener('abort', disconnectOnShutdown));
    // An aborted signal never fires again for a listener added afterwards.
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

      clearTimeout(initTimer);
      done(null, connection);
    },
  );
};

export const createDatabasePool = (poolConfig: DatabasePoolConfig): Knex =>
  knex({
    client: 'pg',
    // PG14 is the supported SQL baseline. Avoid Knex's server-version query on each new connection.
    version: '14',
    connection: {
      connectionString: poolConfig.url,
      application_name: poolConfig.applicationName,
      statement_timeout: poolConfig.statementTimeoutMs,
      connectionTimeoutMillis: poolConfig.acquireTimeoutMs,
      // Keepalive detects broken idle connections; PostgreSQL owns statement execution deadlines.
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
