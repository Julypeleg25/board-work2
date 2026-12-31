import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import type {
  BoardCountEvent,
  BoardResult,
  EntityVersionChange,
  EntityVersionSubscriptionResponse,
} from '@herd/models';
import { createClient, type FormattedExecutionResult } from 'graphql-ws';
import WebSocket from 'ws';
import { fetchEagleVersions } from '../../../src/eagles/entities/eagle-entity.queries';
import { createTestKnex, ID, loadHerdFixture } from '../../fixtures/herd-fixture';
import {
  findFreePort,
  SERVICE_HOST,
  SERVICE_STARTUP_TIMEOUT_MS,
  startService,
  stopService,
} from '../../helpers/service-process';

type OperationResult<TData> = FormattedExecutionResult<TData, unknown>;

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
const BOARD_ID = 'board-1';
const FIXTURE_FOX_ID = '301';
const FIXTURE_FOX_EAGLE_COUNT = 3;
const FIXTURE_FIRST_EAGLE_MOOSE_ID = '201';

const db = createTestKnex();
let servicePort = 0;
let service: ChildProcess | undefined;

const client = createClient({
  url: () => `ws://${SERVICE_HOST}:${servicePort}/graphql`,
  webSocketImpl: WebSocket,
  retryAttempts: 0,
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

const watchEntity = (entityId: string): Promise<OperationResult<UpdateEntityVersionSubscriptionsData>> =>
  vi.waitFor(
    async () => {
      const result = await readFirstResult(
        client.iterate<UpdateEntityVersionSubscriptionsData>({
          query: UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
          variables: { entitiesToWatch: [{ id: entityId }] },
        }),
      );

      expect(result.errors).toBeUndefined();

      return result;
    },
    { timeout: 10_000, interval: 100 },
  );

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

describe('board, filter options, entities, bank ids and planning names, called through the schema', () => {
  const runOperation = async (query: string, variables: Record<string, unknown>) => {
    const result = await readFirstResult(client.iterate<Record<string, unknown>>({ query, variables }));

    expect(result.errors).toBeUndefined();

    return result.data;
  };
  const selectionQuery = { characterType: 'OPERATIONAL', selection: { foxIds: [FIXTURE_FOX_ID] } };

  it('delivers the board of a selection as a tree of groups', async () => {
    const data = await runOperation(
      `subscription Board($boardId: ID!, $query: BoardQueryInput!) {
        board(boardId: $boardId, query: $query) { boardId result }
      }`,
      { boardId: BOARD_ID, query: { ...selectionQuery, groupBy: ['CLAN'] } },
    );

    expect(data).toMatchObject({
      board: {
        boardId: BOARD_ID,
        result: { total: FIXTURE_FOX_EAGLE_COUNT, limitedCount: FIXTURE_FOX_EAGLE_COUNT, eagleIds: [] },
      },
    });

    const { result } = (data as { board: { result: BoardResult } }).board;

    expect(result.rootGroupIds.map((groupId) => result.groups[groupId])).toMatchObject([
      { option: 'CLAN', key: 'ambush', eagleIds: [ID.e2] },
      { option: 'CLAN', key: 'meadow', eagleIds: [ID.e1] },
      { option: 'CLAN', key: null, eagleIds: ['104'] },
    ]);
  });

  it('delivers the filter options of a selection', async () => {
    const data = await runOperation(
      `subscription BoardFilterOptions($query: FilterOptionsQueryInput!) { boardFilterOptions(query: $query) }`,
      { query: { characterType: 'OPERATIONAL', selection: { wolfIds: ['701'] } } },
    );

    expect(data).toMatchObject({ boardFilterOptions: { wolves: [{ id: '701', name: 'Pack A' }] } });
  });

  it('returns the eagles of the given ids with their version', async () => {
    const data = await runOperation(
      `query EaglesByIds($ids: [ID!]!) { eaglesByIds(characterType: OPERATIONAL, ids: $ids) { id version badgers } }`,
      { ids: [ID.e1] },
    );
    const version = (await db.transaction((transaction) => fetchEagleVersions([ID.e1], transaction))).get(
      ID.e1,
    );

    expect(data).toMatchObject({ eaglesByIds: [{ id: ID.e1, version }] });
  });

  it('returns the bank eagle ids of a selection', async () => {
    const data = await runOperation(
      `query BankEagleIds($input: EagleBankInput!) { bankEagleIds(input: $input) }`,
      { input: { characterType: 'OPERATIONAL', presetIds: ['p1'] } },
    );

    expect(data).toEqual({ bankEagleIds: [ID.e3] });
  });

  it('returns the planning names of an eagle', async () => {
    const data = await runOperation(
      `query EaglePlanningNames($eagleId: ID!) {
        eaglePlanningNames(eagleId: $eagleId) { wolfNames hawkNames campaignNames }
      }`,
      { eagleId: ID.e1 },
    );

    expect(data).toEqual({
      eaglePlanningNames: { wolfNames: ['Pack A'], hawkNames: ['Hawk One'], campaignNames: [] },
    });
  });
});

describe('GraphQL WebSocket API', () => {
  it('delivers the count of a fixture selection as the first boardCount event', async () => {
    const firstEvent = await readFirstResult(subscribeToBoardCount([FIXTURE_FOX_ID]));

    expect(firstEvent).toEqual({
      data: { boardCount: { boardId: BOARD_ID, total: FIXTURE_FOX_EAGLE_COUNT } },
    });
  });

  it('accepts the true or false filters as lists, where both values together mean no filter', async () => {
    const result = await readFirstResult(
      client.iterate<BoardCountData>({
        query: BOARD_COUNT_SUBSCRIPTION,
        variables: {
          boardId: BOARD_ID,
          query: {
            characterType: 'OPERATIONAL',
            selection: { foxIds: [FIXTURE_FOX_ID] },
            filters: { hasPartner: [true], isAlternativeOptions: [true, false] },
          },
        },
      }),
    );

    expect(result.errors).toBeUndefined();
    expect(result.data?.boardCount.total).toBe(1);
  });

  it('delivers the current version of a fixture eagle watched through a mutation on the same socket', async () => {
    const currentVersions = await db.transaction((transaction) => fetchEagleVersions([ID.e1], transaction));
    const versionChanges = client.iterate<EntityVersionChangesData>({
      query: ENTITY_VERSION_CHANGES_SUBSCRIPTION,
    });

    const mutationResult = await watchEntity(ID.e1);
    const firstVersionChanges = await readFirstResult(versionChanges);

    expect(mutationResult.data).toEqual({ updateEntityVersionSubscriptions: { subscribedEntityCount: 1 } });
    expect(currentVersions.get(ID.e1)).toEqual(expect.any(String));
    expect(firstVersionChanges).toEqual({
      data: { entityVersionChanges: [{ id: ID.e1, version: currentVersions.get(ID.e1) }] },
    });
  });

  it('delivers the new version of a watched eagle when its data changes', async () => {
    const versionChanges = client.iterate<EntityVersionChangesData>({
      query: ENTITY_VERSION_CHANGES_SUBSCRIPTION,
    });

    await watchEntity(ID.e1);

    const firstVersionChanges = await versionChanges.next();

    await db.raw('UPDATE herd.eagle SET "huntStatus" = ? WHERE id = ?', ['FULL', ID.e1]);

    const nextVersionChanges = await versionChanges.next();
    const versionsAfterChange = await db.transaction((transaction) =>
      fetchEagleVersions([ID.e1], transaction),
    );

    expect(nextVersionChanges.value).toEqual({
      data: { entityVersionChanges: [{ id: ID.e1, version: versionsAfterChange.get(ID.e1) }] },
    });
    expect(nextVersionChanges.value).not.toEqual(firstVersionChanges.value);
    await versionChanges.return?.();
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

    try {
      await expect(searchResults.next()).resolves.toMatchObject({
        value: { data: { searchEagleIds: [ID.e1, ID.e3] } },
      });
    } finally {
      await searchResults.return?.();
      await db.raw('UPDATE herd.moose SET code = ? WHERE id = ?', ['AB-100', FIXTURE_FIRST_EAGLE_MOOSE_ID]);
    }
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
