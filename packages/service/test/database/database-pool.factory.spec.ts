import type { Knex } from 'knex';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE_TRANSACTION_TIMEOUT_MS, WORK_MEM } from '../../src/database/database-pool.constants';
import { createDatabasePool } from '../../src/database/database-pool.factory';

type AfterCreate = (connection: unknown, done: (error: Error | null, connection: unknown) => void) => void;

const createConnection = (initializationError?: Error) => {
  const endListeners: (() => void)[] = [];

  return {
    query: vi.fn((_sql: string, _bindings: unknown[], callback: (error?: Error) => void) =>
      callback(initializationError),
    ),
    end: vi.fn(async () => endListeners.forEach((listener) => listener())),
    once: vi.fn((_event: 'end', listener: () => void) => endListeners.push(listener)),
  };
};

describe('createDatabasePool', () => {
  const pools: Knex[] = [];
  const createPool = (shutdownSignal?: AbortSignal) => {
    const pool = createDatabasePool({
      url: 'postgresql://reader@database.test:5432/herd',
      maxConnections: 4,
      acquireTimeoutMs: 2_000,
      statementTimeoutMs: 7_000,
      applicationName: 'herd-board-test',
      shutdownSignal,
    });
    pools.push(pool);
    const { connection, pool: poolConfig } = pool.client.config as {
      connection: Record<string, unknown>;
      pool: { min: number; max: number; afterCreate: AfterCreate };
    };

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

  it('ends its connections when the service shuts down, which stops their running statements', () => {
    const shutdownController = new AbortController();
    const { poolConfig } = createPool(shutdownController.signal);
    const connection = createConnection();
    poolConfig.afterCreate(connection, vi.fn());

    shutdownController.abort();

    expect(connection.end).toHaveBeenCalledTimes(1);
  });

  it('rejects a connection created after shutdown began', () => {
    const { poolConfig } = createPool(AbortSignal.abort());
    const connection = createConnection();
    const done = vi.fn();

    poolConfig.afterCreate(connection, done);

    expect(connection.query).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledExactlyOnceWith(expect.any(Error), connection);
  });

  it('leaves connections alone on shutdown when the pool was created without a shutdown signal', () => {
    const { poolConfig } = createPool();
    const connection = createConnection();

    poolConfig.afterCreate(connection, vi.fn());

    expect(connection.once).not.toHaveBeenCalled();
  });
});
