import type { Knex } from 'knex';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseQueryCallback } from '../../src/database/database-connection.types';
import { withReadOnlyTransaction } from '../../src/database/database-connection.utils';

const createDatabase = () => {
  const connection = { end: vi.fn().mockResolvedValue(undefined) };
  const client = {
    acquireConnection: vi.fn().mockResolvedValue(connection),
    releaseConnection: vi.fn().mockResolvedValue(undefined),
  };
  const transaction = {} as Knex.Transaction;
  const startTransaction = vi.fn((queryCallback: DatabaseQueryCallback<unknown>) =>
    queryCallback(transaction),
  );

  return {
    database: { client, transaction: startTransaction } as unknown as Knex,
    client,
    connection,
    transaction,
    startTransaction,
  };
};

describe('withReadOnlyTransaction', () => {
  it('runs the callback in a read-only repeatable-read transaction on a pooled connection and releases it afterwards', async () => {
    const { database, client, connection, transaction, startTransaction } = createDatabase();

    const result = await withReadOnlyTransaction(database, new AbortController().signal, async (given) => {
      expect(given).toBe(transaction);
      expect(client.releaseConnection).not.toHaveBeenCalled();

      return 'result';
    });

    expect(result).toBe('result');
    expect(startTransaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      isolationLevel: 'repeatable read',
      readOnly: true,
      connection,
    });
    expect(client.releaseConnection).toHaveBeenCalledExactlyOnceWith(connection);
    expect(connection.end).not.toHaveBeenCalled();
  });

  it('releases the connection when the callback fails', async () => {
    const { database, client } = createDatabase();

    await expect(
      withReadOnlyTransaction(database, new AbortController().signal, () =>
        Promise.reject(new Error('query failed')),
      ),
    ).rejects.toThrow('query failed');
    expect(client.releaseConnection).toHaveBeenCalledTimes(1);
  });

  it('ends the connection on cancellation, so a running statement stops, and releases it after the end', async () => {
    const { database, client, connection } = createDatabase();
    const cancellation = new AbortController();
    const events: string[] = [];
    connection.end.mockImplementation(async () => void events.push('end'));
    client.releaseConnection.mockImplementation(async () => void events.push('release'));

    await withReadOnlyTransaction(database, cancellation.signal, async () => cancellation.abort());

    expect(events).toEqual(['end', 'release']);
  });

  it('does not run the callback when cancellation happened before the connection was acquired', async () => {
    const { database, client } = createDatabase();
    const callback = vi.fn();

    await expect(withReadOnlyTransaction(database, AbortSignal.abort(), callback)).rejects.toThrow();
    expect(callback).not.toHaveBeenCalled();
    expect(client.releaseConnection).toHaveBeenCalledTimes(1);
  });

  it('stops reacting to cancellation after the callback finished', async () => {
    const { database, connection } = createDatabase();
    const cancellation = new AbortController();

    await withReadOnlyTransaction(database, cancellation.signal, async () => 'done');
    cancellation.abort();

    expect(connection.end).not.toHaveBeenCalled();
  });
});
