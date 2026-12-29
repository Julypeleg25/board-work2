import knex, { type Knex } from 'knex';
import {
  CLIENT_CONNECTION_CHECK_INTERVAL_MS,
  IDLE_TRANSACTION_TIMEOUT_MS,
  WORK_MEM,
} from './database-pool.constants';
import type { DatabasePoolConfig } from './database-pool.types';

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
      options: `-c jit=off -c work_mem=${WORK_MEM} -c client_connection_check_interval=${CLIENT_CONNECTION_CHECK_INTERVAL_MS}`,
    },
    pool: {
      min: 0,
      max: poolConfig.maxConnections,
    },
    acquireConnectionTimeout: poolConfig.acquireTimeoutMs,
  });
