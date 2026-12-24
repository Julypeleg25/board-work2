import type { Knex } from 'knex';
import { vi, type Mock } from 'vitest';

export interface MockTransaction {
  readonly raw: Mock;
  readonly transaction: Knex.Transaction;
}

export const createMockTransaction = (...rowsByCall: unknown[][]): MockTransaction => {
  const raw = vi.fn();

  for (const rows of rowsByCall) raw.mockResolvedValueOnce({ rows });

  return { raw, transaction: { raw } as unknown as Knex.Transaction };
};

export const flushPromises = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};
