import knex, { type Knex } from 'knex';
import type { Client } from 'pg';
import {
  ACQUIRE_TIMEOUT_MS,
  CLIENT_CONNECTION_CHECK_INTERVAL_MS,
  CONNECT_TIMEOUT_MS,
  APPLICATION_NAME,
  IDLE_TRANSACTION_TIMEOUT_MS,
  MAX_CONNECTIONS,
  WORK_MEM,
} from './database-pool.constants';
import type { ConnectionInitializedCallback } from './database-pool.types';

const initializeConnection = (connection: Client, done: ConnectionInitializedCallback): void => {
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

export const createDatabasePool = (url: string): Knex =>
  knex({
    client: 'pg',
    version: '14',
    connection: {
      connectionString: url,
      application_name: APPLICATION_NAME,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      keepAlive: true,
      idle_in_transaction_session_timeout: IDLE_TRANSACTION_TIMEOUT_MS,
    },
    pool: {
      min: 0,
      max: MAX_CONNECTIONS,
      afterCreate: initializeConnection,
    },
    acquireConnectionTimeout: ACQUIRE_TIMEOUT_MS,
  });
