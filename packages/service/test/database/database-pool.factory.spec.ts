import type { Knex } from 'knex';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE_TRANSACTION_TIMEOUT_MS, WORK_MEM } from '../../src/database/database-pool.constants';
import { createDatabasePool } from '../../src/database/database-pool.factory';

type AfterCreate = (connection: unknown, done: (error: Error | null, connection: unknown) => void) => void;

interface PoolSizeAndSetup {
  min: number;
  max: number;
  afterCreate: AfterCreate;
}

interface DatabaseClientConfig {
  connection: Record<string, unknown>;
  pool: PoolSizeAndSetup;
}

const createConnection = (initializationError?: Error) => ({
  query: vi.fn((_sql: string, _bindings: unknown[], callback: (error?: Error) => void) =>
    callback(initializationError),
  ),
  end: vi.fn(async () => undefined),
});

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

  it('configures timeouts, the application name and the pool size from the given settings', () => {
    const { connectionConfig, poolConfig } = createPool();

    expect(connectionConfig).toMatchObject({
      connectionString: 'postgresql://reader@database.test:5432/herd',
      application_name: 'herd-board-test',
      statement_timeout: 7_000,
      connectionTimeoutMillis: 2_000,
      idle_in_transaction_session_timeout: IDLE_TRANSACTION_TIMEOUT_MS,
      keepAlive: true,
    });
    expect(poolConfig).toMatchObject({ min: 0, max: 4 });
  });

  it('applies the session settings to every new connection before handing it out', () => {
    const { poolConfig } = createPool();
    const connection = createConnection();
    const done = vi.fn();

    poolConfig.afterCreate(connection, done);

    expect(connection.query.mock.calls[0][0]).toContain("set_config('jit', 'off', false)");
    expect(connection.query.mock.calls[0][1]).toEqual([WORK_MEM, '1000ms']);
    expect(done).toHaveBeenCalledExactlyOnceWith(null, connection);
  });

  it('closes and rejects a connection whose session settings could not be applied', () => {
    const { poolConfig } = createPool();
    const initializationError = new Error('permission denied');
    const connection = createConnection(initializationError);
    const done = vi.fn();

    poolConfig.afterCreate(connection, done);

    expect(connection.end).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledExactlyOnceWith(initializationError, connection);
  });
});
