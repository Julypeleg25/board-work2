import type { Knex } from 'knex';
import { vi, type Mock } from 'vitest';

export interface MockTransaction {
  readonly raw: Mock;
  readonly transaction: Knex.Transaction;
}

export const createMockDatabasePool = () => {
  const connection = { end: vi.fn().mockResolvedValue(undefined) };
  const client = {
    acquireConnection: vi.fn().mockResolvedValue(connection),
    releaseConnection: vi.fn().mockResolvedValue(undefined),
  };
  const transaction = {} as Knex.Transaction;
  const startTransaction = vi.fn((queryCallback: (transaction: Knex.Transaction) => unknown) =>
    queryCallback(transaction),
  );

  return {
    databasePool: { client, transaction: startTransaction } as unknown as Knex,
    client,
    connection,
    transaction,
    startTransaction,
  };
};

export const createMockTransaction = (...rowsByCall: unknown[][]): MockTransaction => {
  const raw = vi.fn();

  for (const rows of rowsByCall) raw.mockResolvedValueOnce({ rows });

  return { raw, transaction: { raw } as unknown as Knex.Transaction };
};
