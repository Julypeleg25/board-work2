import type { Knex } from 'knex';
import { describe, expect, it, vi } from 'vitest';
import { withDatabaseConnection } from '../../src/database/database-connection.utils';

const createDatabase = () => {
  const connection = { end: vi.fn().mockResolvedValue(undefined) };
  const client = {
    acquireConnection: vi.fn().mockResolvedValue(connection),
    releaseConnection: vi.fn().mockResolvedValue(undefined),
  };

  return { database: { client } as unknown as Knex, client, connection };
};

describe('withDatabaseConnection', () => {
  it('passes a pooled connection to the callback and releases it afterwards', async () => {
    const { database, client, connection } = createDatabase();

    const result = await withDatabaseConnection(database, new AbortController().signal, async (acquired) => {
      expect(acquired).toBe(connection);
      expect(client.releaseConnection).not.toHaveBeenCalled();

      return 'result';
    });

    expect(result).toBe('result');
    expect(client.releaseConnection).toHaveBeenCalledExactlyOnceWith(connection);
    expect(connection.end).not.toHaveBeenCalled();
  });

  it('releases the connection when the callback fails', async () => {
    const { database, client } = createDatabase();

    await expect(
      withDatabaseConnection(database, new AbortController().signal, () =>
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

    await withDatabaseConnection(database, cancellation.signal, async () => cancellation.abort());

    expect(events).toEqual(['end', 'release']);
  });

  it('does not run the callback when cancellation happened before the connection was acquired', async () => {
    const { database, client } = createDatabase();
    const callback = vi.fn();

    await expect(withDatabaseConnection(database, AbortSignal.abort(), callback)).rejects.toThrow();
    expect(callback).not.toHaveBeenCalled();
    expect(client.releaseConnection).toHaveBeenCalledTimes(1);
  });

  it('stops reacting to cancellation after the callback finished', async () => {
    const { database, connection } = createDatabase();
    const cancellation = new AbortController();

    await withDatabaseConnection(database, cancellation.signal, async () => 'done');
    cancellation.abort();

    expect(connection.end).not.toHaveBeenCalled();
  });
});
