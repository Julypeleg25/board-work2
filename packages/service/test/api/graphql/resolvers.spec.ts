import { DEFAULT_SORT, HerdEnvironment, HerdMode } from '@herd/contract';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { BoardResolver } from '../../../src/api/graphql/board.resolver';
import { EagleEntityResolver } from '../../../src/api/graphql/eagle-entity.resolver';
import { EagleLookupResolver } from '../../../src/api/graphql/eagle-lookup.resolver';
import { FilterOptionsResolver } from '../../../src/api/graphql/filter-options.resolver';
import type { SharedQueryRegistry } from '../../../src/board/shared-queries/shared-query-registry';
import type { DatabaseQueryFetcher } from '../../../src/database/database-query-fetcher/database-query-fetcher';
import type { DatabaseQueryCallback } from '../../../src/database/database-query-fetcher/database-query-fetcher.types';
import type { EagleEntityRepository } from '../../../src/eagles/entities/eagle-entity.repository';
import type { EntityDataVersionSubscriptions } from '../../../src/eagles/entities/entity-data-version-subscriptions';
import type { EaglePlanningNamesRepository } from '../../../src/eagles/lookup/eagle-planning-names.repository';
import type { EagleSearchRepository } from '../../../src/eagles/lookup/eagle-search.repository';

const TRANSACTION = { name: 'transaction' };
const SELECTION_QUERY = { herdEnvironment: HerdEnvironment.LIVE, selection: { foxIds: ['f1'] } };

const createDatabaseQueryFetcher = () => {
  const fetchQueryResult = vi.fn((_queryName: string, queryCallback: DatabaseQueryCallback<unknown>) =>
    queryCallback(TRANSACTION as never),
  );

  return { fetchQueryResult, databaseQueryFetcher: { fetchQueryResult } as unknown as DatabaseQueryFetcher };
};

const createSharedQueryRegistry = () => {
  const unsubscribe = vi.fn();
  const registry = {
    subscribeToBoardResults: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
    subscribeToBoardCount: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
    subscribeToFilterOptions: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
  };

  return { registry, unsubscribe, sharedQueryRegistry: registry as unknown as SharedQueryRegistry };
};

describe('BoardResolver', () => {
  it('streams board results as snapshot events of the requested board', async () => {
    const { registry, unsubscribe, sharedQueryRegistry } = createSharedQueryRegistry();
    const boardResult = { total: 1 };

    const stream = new BoardResolver(sharedQueryRegistry).subscribeToBoardResults('board-1', {
      ...SELECTION_QUERY,
      groupBy: [],
    });
    registry.subscribeToBoardResults.mock.calls[0][1](boardResult as never);

    expect(registry.subscribeToBoardResults.mock.calls[0][0]).toEqual({
      ...SELECTION_QUERY,
      filters: {},
      groupBy: [],
      sort: DEFAULT_SORT,
    });
    await expect(stream.next()).resolves.toEqual({
      value: { kind: 'snapshot', boardId: 'board-1', result: boardResult },
      done: false,
    });

    await stream.return!();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('streams board counts as count events of the requested board', async () => {
    const { registry, sharedQueryRegistry } = createSharedQueryRegistry();

    const stream = new BoardResolver(sharedQueryRegistry).subscribeToBoardCount('board-1', SELECTION_QUERY);
    registry.subscribeToBoardCount.mock.calls[0][1](4 as never);

    await expect(stream.next()).resolves.toEqual({
      value: { kind: 'count', boardId: 'board-1', total: 4 },
      done: false,
    });
  });

  it('rejects an invalid query before it subscribes to anything', () => {
    const { registry, sharedQueryRegistry } = createSharedQueryRegistry();

    expect(() =>
      new BoardResolver(sharedQueryRegistry).subscribeToBoardCount('board-1', {
        ...SELECTION_QUERY,
        selection: { foxIds: [''] },
      }),
    ).toThrow(GraphQLError);
    expect(registry.subscribeToBoardCount).not.toHaveBeenCalled();
  });
});

describe('FilterOptionsResolver', () => {
  it('streams the filter options of the selection', async () => {
    const { registry, unsubscribe, sharedQueryRegistry } = createSharedQueryRegistry();
    const filterOptions = { otters: [] };

    const stream = new FilterOptionsResolver(sharedQueryRegistry).subscribeToBoardFilterOptions(
      SELECTION_QUERY,
    );
    registry.subscribeToFilterOptions.mock.calls[0][1](filterOptions as never);

    expect(registry.subscribeToFilterOptions.mock.calls[0][0]).toEqual(SELECTION_QUERY);
    await expect(stream.next()).resolves.toEqual({ value: filterOptions, done: false });

    await stream.return!();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('EagleEntityResolver', () => {
  const createResolver = () => {
    const { fetchQueryResult, databaseQueryFetcher } = createDatabaseQueryFetcher();
    const entityRepository = { fetchEaglesByIds: vi.fn().mockResolvedValue([{ id: '101', version: 'v1' }]) };
    const entityVersionSubscriptions = {
      openUpdateStream: vi.fn(),
      closeUpdateStream: vi.fn(),
      updateSubscribedEntities: vi.fn().mockReturnValue(3),
    };
    const resolver = new EagleEntityResolver(
      entityRepository as unknown as EagleEntityRepository,
      entityVersionSubscriptions as unknown as EntityDataVersionSubscriptions,
      databaseQueryFetcher,
    );

    return { resolver, entityRepository, entityVersionSubscriptions, fetchQueryResult };
  };
  const webSocket = {} as WebSocket;

  it('fetches the requested entities in one database read', async () => {
    const { resolver, entityRepository, fetchQueryResult } = createResolver();

    await expect(resolver.fetchEaglesByIds(['101'])).resolves.toEqual([{ id: '101', version: 'v1' }]);
    expect(entityRepository.fetchEaglesByIds).toHaveBeenCalledWith(['101'], TRANSACTION);
    expect(fetchQueryResult).toHaveBeenCalledExactlyOnceWith('eaglesByIds', expect.any(Function));
  });

  it('answers an empty id list without reading the database', async () => {
    const { resolver, fetchQueryResult } = createResolver();

    await expect(resolver.fetchEaglesByIds([])).resolves.toEqual([]);
    expect(fetchQueryResult).not.toHaveBeenCalled();
  });

  it('rejects an invalid id without reading the database', async () => {
    const { resolver, fetchQueryResult } = createResolver();

    await expect(resolver.fetchEaglesByIds([''])).rejects.toBeInstanceOf(GraphQLError);
    expect(fetchQueryResult).not.toHaveBeenCalled();
  });

  it('opens a version stream for the socket and closes it when the client stops', async () => {
    const { resolver, entityVersionSubscriptions } = createResolver();

    const stream = resolver.subscribeToEntityVersionChanges(webSocket);

    expect(entityVersionSubscriptions.openUpdateStream).toHaveBeenCalledExactlyOnceWith(webSocket, stream);

    await stream.return!();
    expect(entityVersionSubscriptions.closeUpdateStream).toHaveBeenCalledExactlyOnceWith(webSocket);
  });

  it('updates the watched entities of the socket and returns how many it watches now', () => {
    const { resolver, entityVersionSubscriptions } = createResolver();

    const response = resolver.updateEntityVersionSubscriptions(
      webSocket,
      [{ id: '101', version: 'v1' }],
      null,
    );

    expect(response).toEqual({ subscribedEntityCount: 3 });
    expect(entityVersionSubscriptions.updateSubscribedEntities).toHaveBeenCalledExactlyOnceWith(
      webSocket,
      [{ id: '101', version: 'v1' }],
      [],
    );
  });

  it('rejects invalid watched entities without changing the subscriptions', () => {
    const { resolver, entityVersionSubscriptions } = createResolver();

    expect(() => resolver.updateEntityVersionSubscriptions(webSocket, [{ id: '' }], [])).toThrow(
      GraphQLError,
    );
    expect(entityVersionSubscriptions.updateSubscribedEntities).not.toHaveBeenCalled();
  });
});

describe('EagleLookupResolver', () => {
  const createResolver = () => {
    const { fetchQueryResult, databaseQueryFetcher } = createDatabaseQueryFetcher();
    const eagleSearchRepository = {
      findEagleIdsBySelection: vi.fn().mockResolvedValue(['101']),
      findEagleIdsByMooseCode: vi.fn().mockResolvedValue(['102']),
    };
    const planningNamesRepository = { fetchEaglePlanningNames: vi.fn().mockResolvedValue({ wolfNames: [] }) };
    const resolver = new EagleLookupResolver(
      eagleSearchRepository as unknown as EagleSearchRepository,
      planningNamesRepository as unknown as EaglePlanningNamesRepository,
      databaseQueryFetcher,
    );

    return { resolver, eagleSearchRepository, planningNamesRepository, fetchQueryResult };
  };
  const herdMode = Object.values(HerdMode)[0];

  it('finds bank eagle ids by the selection fields of the input', async () => {
    const { resolver, eagleSearchRepository } = createResolver();

    await expect(resolver.fetchBankEagleIds({ herdMode, foxIds: ['f1'], owlIds: null })).resolves.toEqual([
      '101',
    ]);
    expect(eagleSearchRepository.findEagleIdsBySelection).toHaveBeenCalledWith(
      { foxIds: ['f1'] },
      TRANSACTION,
    );
  });

  it('answers a bank input without any selection without reading the database', async () => {
    const { resolver, fetchQueryResult } = createResolver();

    await expect(resolver.fetchBankEagleIds({ herdMode, foxIds: [] })).resolves.toEqual([]);
    await expect(resolver.fetchBankEagleIds({ herdMode })).resolves.toEqual([]);
    expect(fetchQueryResult).not.toHaveBeenCalled();
  });

  it('finds those of the given eagles whose moose code contains the text', async () => {
    const { resolver, eagleSearchRepository } = createResolver();

    await expect(resolver.findEagleIdsByMooseCode(['101', '102'], 'A1')).resolves.toEqual(['102']);
    expect(eagleSearchRepository.findEagleIdsByMooseCode).toHaveBeenCalledWith(
      ['101', '102'],
      'A1',
      TRANSACTION,
    );
  });

  it('answers for no eagles without reading the database', async () => {
    const { resolver, fetchQueryResult } = createResolver();

    await expect(resolver.findEagleIdsByMooseCode([], 'A1')).resolves.toEqual([]);
    expect(fetchQueryResult).not.toHaveBeenCalled();
  });

  it('fetches the planning names of one eagle and rejects an empty id', async () => {
    const { resolver, planningNamesRepository } = createResolver();

    await expect(resolver.fetchEaglePlanningNames('101')).resolves.toEqual({ wolfNames: [] });
    expect(planningNamesRepository.fetchEaglePlanningNames).toHaveBeenCalledWith('101', TRANSACTION);
    expect(() => resolver.fetchEaglePlanningNames('')).toThrow(GraphQLError);
  });
});
