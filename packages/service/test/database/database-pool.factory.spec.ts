import type { Knex } from 'knex';
import { afterEach, describe, expect, it } from 'vitest';
import { IDLE_TRANSACTION_TIMEOUT_MS, WORK_MEM } from '../../src/database/database-pool.constants';
import { createDatabasePool } from '../../src/database/database-pool.factory';

interface PoolSize {
  min: number;
  max: number;
}

interface DatabaseClientConfig {
  connection: Record<string, unknown>;
  pool: PoolSize;
}

describe('createDatabasePool', () => {
  const pools: Knex[] = [];
  const createPool = () => {
    const pool = createDatabasePool({
      url: 'postgresql://reader@database.test:5432/herd',
      maxConnections: 4,
      acquireTimeoutMs: 2_000,
      statementTimeoutMs: 7_000,
      applicationName: 'herd-board-test',
    });
    pools.push(pool);
    const { connection, pool: poolConfig } = pool.client.config as DatabaseClientConfig;

    return { pool, connectionConfig: connection, poolConfig };
  };

  afterEach(async () => {
    await Promise.all(pools.splice(0).map((pool) => pool.destroy()));
  });

  it('configures timeouts, session settings, the application name and the pool size', () => {
    const { connectionConfig, poolConfig } = createPool();

    expect(connectionConfig).toMatchObject({
      connectionString: 'postgresql://reader@database.test:5432/herd',
      application_name: 'herd-board-test',
      statement_timeout: 7_000,
      connectionTimeoutMillis: 2_000,
      idle_in_transaction_session_timeout: IDLE_TRANSACTION_TIMEOUT_MS,
      keepAlive: true,
      options: `-c jit=off -c work_mem=${WORK_MEM} -c client_connection_check_interval=1000`,
    });
    expect(poolConfig).toMatchObject({ min: 0, max: 4 });
  });
});
