import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { BoardCountEvent, EntityVersionChange, EntityVersionSubscriptionResponse } from '@herd/models';
import { createClient, type ExecutionResult } from 'graphql-ws';
import WebSocket from 'ws';
import { fetchEagleVersions } from '../../../src/eagles/entities/eagle-entity.queries';
import { createTestKnex, ID, loadHerdFixture, TEST_DATABASE_URL } from '../../fixtures/herd-fixture';

type OperationResult<TData> = ExecutionResult<TData, unknown>;

interface BoardCountData {
  readonly boardCount: BoardCountEvent;
}

interface EntityVersionChangesData {
  readonly entityVersionChanges: readonly EntityVersionChange[];
}

interface SearchEagleIdsData {
  readonly searchEagleIds: readonly string[];
}

interface UpdateEntityVersionSubscriptionsData {
  readonly updateEntityVersionSubscriptions: EntityVersionSubscriptionResponse;
}

const BOARD_COUNT_SUBSCRIPTION = `subscription BoardCount($boardId: ID!, $query: BoardCountQueryInput!) {
  boardCount(boardId: $boardId, query: $query) { boardId total }
}`;
const SEARCH_EAGLE_IDS_SUBSCRIPTION = `subscription SearchEagleIds($input: EagleCodeSearchInput!) {
  searchEagleIds(input: $input)
}`;
const ENTITY_VERSION_CHANGES_SUBSCRIPTION = `subscription EntityVersionChanges { entityVersionChanges(characterType: OPERATIONAL) { id version } }`;
const UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION = `mutation UpdateEntityVersionSubscriptions(
  $entitiesToWatch: [EntityVersionSubscriptionInput!]
  $entityIdsToUnwatch: [ID!]
) {
  updateEntityVersionSubscriptions(entitiesToWatch: $entitiesToWatch, entityIdsToUnwatch: $entityIdsToUnwatch) {
    subscribedEntityCount
  }
}`;
const SERVICE_STARTUP_TIMEOUT_MS = 20_000;
const BOARD_ID = 'board-1';
const FIXTURE_FOX_ID = '301';
const FIXTURE_FOX_EAGLE_COUNT = 2;
const FIXTURE_FIRST_EAGLE_MOOSE_ID = '201';

const db = createTestKnex();
let servicePort = 0;
let service: ChildProcess | undefined;

const client = createClient({
  url: () => `ws://127.0.0.1:${servicePort}/graphql`,
  webSocketImpl: WebSocket,
  retryAttempts: 0,
});

const findFreePort = async (): Promise<number> => {
  const server = createServer();

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();

  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));

  if (!address || typeof address === 'string') throw new Error('missing test port');

  return address.port;
};

const startService = (port: number): Promise<ChildProcess> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(__dirname, '../../../dist/main.js')], {
      env: {
        ...process.env,
        PORT: String(port),
        HERD_PG_URL: TEST_DATABASE_URL,
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`service startup timed out: ${output}`));
    }, SERVICE_STARTUP_TIMEOUT_MS);

    const failStartup = (): void => {
      clearTimeout(timeout);
      reject(new Error(`service exited during startup: ${output}`));
    };

    const readOutput = (chunk: Buffer): void => {
      output += chunk.toString();

      if (!output.includes('Service is listening')) return;

      clearTimeout(timeout);
      child.off('exit', failStartup);
      resolve(child);
    };

    child.stdout.on('data', readOutput);
    child.stderr.on('data', readOutput);
    child.once('exit', failStartup);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });

const stopService = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();

      return;
    }

    child.once('exit', () => resolve());
    child.kill();
  });

const readFirstResult = async <TData>(
  results: AsyncIterableIterator<OperationResult<TData>>,
): Promise<OperationResult<TData>> => {
  for await (const result of results) return result;

  throw new Error('operation completed without a result');
};

const subscribeToBoardCount = (
  foxIds: readonly string[],
): AsyncIterableIterator<OperationResult<BoardCountData>> =>
  client.iterate<BoardCountData>({
    query: BOARD_COUNT_SUBSCRIPTION,
    variables: { boardId: BOARD_ID, query: { characterType: 'OPERATIONAL', selection: { foxIds } } },
  });

const subscribeToEagleSearch = (
  eagleIds: readonly string[],
  text: string,
): AsyncIterableIterator<OperationResult<SearchEagleIdsData>> =>
  client.iterate<SearchEagleIdsData>({
    query: SEARCH_EAGLE_IDS_SUBSCRIPTION,
    variables: { input: { characterType: 'OPERATIONAL', eagleIds, text } },
  });

beforeAll(async () => {
  await loadHerdFixture(db);

  servicePort = await findFreePort();
  service = await startService(servicePort);
}, SERVICE_STARTUP_TIMEOUT_MS + 10_000);

afterAll(async () => {
  await client.dispose();

  if (service) await stopService(service);

  await db.destroy();
});

describe('GraphQL WebSocket API', () => {
  it('delivers the count of a fixture selection as the first boardCount event', async () => {
    const firstEvent = await readFirstResult(subscribeToBoardCount([FIXTURE_FOX_ID]));

    expect(firstEvent).toEqual({
      data: { boardCount: { boardId: BOARD_ID, total: FIXTURE_FOX_EAGLE_COUNT } },
    });
  });

  it('delivers the current version of a fixture eagle watched through a mutation on the same socket', async () => {
    const currentVersions = await db.transaction((transaction) => fetchEagleVersions([ID.e1], transaction));
    const versionChanges = client.iterate<EntityVersionChangesData>({
      query: ENTITY_VERSION_CHANGES_SUBSCRIPTION,
    });

    const mutationResult = await vi.waitFor(
      async () => {
        const result = await readFirstResult(
          client.iterate<UpdateEntityVersionSubscriptionsData>({
            query: UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
            variables: { entitiesToWatch: [{ id: ID.e1 }] },
          }),
        );

        expect(result.errors).toBeUndefined();

        return result;
      },
      { timeout: 10_000, interval: 100 },
    );
    const firstVersionChanges = await readFirstResult(versionChanges);

    expect(mutationResult.data).toEqual({ updateEntityVersionSubscriptions: { subscribedEntityCount: 1 } });
    expect(currentVersions.get(ID.e1)).toEqual(expect.any(String));
    expect(firstVersionChanges).toEqual({
      data: { entityVersionChanges: [{ id: ID.e1, version: currentVersions.get(ID.e1) }] },
    });
  });

  it('delivers the given eagles whose moose code contains the text, with % as an ordinary character', async () => {
    const eagleIds = [ID.e1, ID.e2, ID.e3];

    await expect(readFirstResult(subscribeToEagleSearch(eagleIds, 'AB-'))).resolves.toEqual({
      data: { searchEagleIds: [ID.e1, ID.e2] },
    });
    await expect(readFirstResult(subscribeToEagleSearch(eagleIds, '0%'))).resolves.toEqual({
      data: { searchEagleIds: [ID.e2] },
    });
    await expect(readFirstResult(subscribeToEagleSearch(eagleIds, ''))).resolves.toEqual({
      data: { searchEagleIds: [ID.e1, ID.e2, ID.e3] },
    });
    await expect(readFirstResult(subscribeToEagleSearch([], 'AB-'))).resolves.toEqual({
      data: { searchEagleIds: [] },
    });
  });

  it('delivers a new list of searched eagle ids when a moose code changes', async () => {
    const searchResults = subscribeToEagleSearch([ID.e1, ID.e3], 'ZZ-');

    await expect(searchResults.next()).resolves.toMatchObject({
      value: { data: { searchEagleIds: [ID.e3] } },
    });

    await db.raw('UPDATE herd.moose SET code = ? WHERE id = ?', ['ZZ-2', FIXTURE_FIRST_EAGLE_MOOSE_ID]);

    await expect(searchResults.next()).resolves.toMatchObject({
      value: { data: { searchEagleIds: [ID.e1, ID.e3] } },
    });
    await searchResults.return?.();
  });

  it('delivers the input validation message, not the internal error message, for an invalid filter', async () => {
    const result = await readFirstResult(
      client.iterate<BoardCountData>({
        query: BOARD_COUNT_SUBSCRIPTION,
        variables: {
          boardId: BOARD_ID,
          query: { characterType: 'OPERATIONAL', selection: {}, filters: { latestEventAt: ['yes'] } },
        },
      }),
    );

    expect(result.data).toBeUndefined();
    expect(result.errors).toEqual([
      expect.objectContaining({
        message:
          "filters.latestEventAt: filters.latestEventAt must be ['true'], ['false'] or two ISO times with an offset",
        extensions: { code: 'BAD_USER_INPUT' },
      }),
    ]);
  });
});
