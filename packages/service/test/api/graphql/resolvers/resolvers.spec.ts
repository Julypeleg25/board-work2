import { CharacterType } from '@herd/models';
import { DEFAULT_SORT } from '../../../../src/api/graphql/graphql.constants';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { BoardResolver } from '../../../../src/api/graphql/resolvers/board.resolver';
import { EagleEntityResolver } from '../../../../src/api/graphql/resolvers/eagle-entity.resolver';
import { EagleLookupResolver } from '../../../../src/api/graphql/resolvers/eagle-lookup.resolver';
import { EagleSearchResolver } from '../../../../src/api/graphql/resolvers/eagle-search.resolver';
import { FilterOptionsResolver } from '../../../../src/api/graphql/resolvers/filter-options.resolver';
import type { SharedQueryRegistry } from '../../../../src/board/shared-queries/shared-query-registry';
import type { DatabaseQueryFetcher } from '../../../../src/database/database-query-fetcher';
import type { DatabaseQueryCallback } from '../../../../src/database/database-connection.types';
import { FETCH_EAGLE_ENTITIES_SQL } from '../../../../src/eagles/entities/eagle-entity.queries';
import type { EntityVersionSubscriptions } from '../../../../src/eagles/entities/entity-version-subscriptions';
import { FETCH_EAGLE_PLANNING_NAMES_SQL } from '../../../../src/eagles/lookup/eagle-planning-names.queries';
import { createMockTransaction } from '../../../helpers/mock-database';

const SELECTION_QUERY = { characterType: CharacterType.OPERATIONAL, selection: { foxIds: ['f1'] } };

const createDatabaseQueryFetcher = (rows: unknown[] = []) => {
  const { raw, transaction } = createMockTransaction(rows);
  const fetchQueryResult = vi.fn((_queryName: string, queryCallback: DatabaseQueryCallback<unknown>) =>
    queryCallback(transaction),
  );

  return {
    raw,
    fetchQueryResult,
    databaseQueryFetcher: { fetchQueryResult } as unknown as DatabaseQueryFetcher,
  };
};

const createSharedQueryRegistry = () => {
  const unsubscribe = vi.fn();
  const registry = {
    subscribeToBoardResults: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
    subscribeToBoardCount: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
    subscribeToFilterOptions: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
    subscribeToEagleSearch: vi.fn((_query: unknown, _listener: (result: never) => void) => unsubscribe),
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
      value: { boardId: 'board-1', result: boardResult },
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
      value: { boardId: 'board-1', total: 4 },
      done: false,
    });
  });

  it('rejects an invalid query before it subscribes to anything', () => {
    const { registry, sharedQueryRegistry } = createSharedQueryRegistry();

    expect(() =>
      new BoardResolver(sharedQueryRegistry).subscribeToBoardCount('board-1', {
        ...SELECTION_QUERY,
        filters: { polygons: [[{ x: 0, y: 0 }]] },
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

describe('EagleSearchResolver', () => {
  it('streams the ids of the given eagles whose moose code contains the text', async () => {
    const { registry, unsubscribe, sharedQueryRegistry } = createSharedQueryRegistry();

    const stream = new EagleSearchResolver(sharedQueryRegistry).subscribeToEagleSearch({
      characterType: CharacterType.OPERATIONAL,
      eagleIds: ['101', '102'],
      text: 'אב',
    });
    registry.subscribeToEagleSearch.mock.calls[0][1](['101'] as never);

    expect(registry.subscribeToEagleSearch.mock.calls[0][0]).toEqual({
      characterType: CharacterType.OPERATIONAL,
      selection: { eagleIds: ['101', '102'] },
      filters: { mooseCodes: ['אב'] },
    });
    await expect(stream.next()).resolves.toEqual({ value: ['101'], done: false });

    await stream.return!();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('EagleEntityResolver', () => {
  const createResolver = () => {
    const { raw, fetchQueryResult, databaseQueryFetcher } = createDatabaseQueryFetcher([
      { data: { id: '101' }, version: 'v1' },
    ]);
    const entityVersionSubscriptions = {
      addUpdateStream: vi.fn(),
      removeUpdateStream: vi.fn(),
      updateSubscribedEntities: vi.fn().mockReturnValue(3),
    };
    const resolver = new EagleEntityResolver(
      entityVersionSubscriptions as unknown as EntityVersionSubscriptions,
      databaseQueryFetcher,
    );

    return { resolver, raw, entityVersionSubscriptions, fetchQueryResult };
  };
  const webSocket = {} as WebSocket;

  it('fetches the requested entities in one database read', async () => {
    const { resolver, raw, fetchQueryResult } = createResolver();

    await expect(resolver.fetchEaglesByIds(['101'])).resolves.toEqual([{ id: '101', version: 'v1' }]);
    expect(raw).toHaveBeenCalledExactlyOnceWith(FETCH_EAGLE_ENTITIES_SQL, [['101']]);
    expect(fetchQueryResult).toHaveBeenCalledExactlyOnceWith('eagles_by_ids', expect.any(Function));
  });

  it('answers an empty id list without reading the database', async () => {
    const { resolver, fetchQueryResult } = createResolver();

    await expect(resolver.fetchEaglesByIds([])).resolves.toEqual([]);
    expect(fetchQueryResult).not.toHaveBeenCalled();
  });

  it('opens a version stream for the socket and closes it when the client stops', async () => {
    const { resolver, entityVersionSubscriptions } = createResolver();

    const stream = resolver.subscribeToEntityVersionChanges(webSocket);

    expect(entityVersionSubscriptions.addUpdateStream).toHaveBeenCalledExactlyOnceWith(webSocket, stream);

    await stream.return!();
    expect(entityVersionSubscriptions.removeUpdateStream).toHaveBeenCalledExactlyOnceWith(webSocket);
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
});

describe('EagleLookupResolver', () => {
  const createResolver = (rows: unknown[] = []) => {
    const { raw, fetchQueryResult, databaseQueryFetcher } = createDatabaseQueryFetcher(rows);
    const resolver = new EagleLookupResolver(databaseQueryFetcher);

    return { resolver, raw, fetchQueryResult };
  };
  const characterType = CharacterType.EMPLOYMENT;

  it('finds bank eagle ids by the selection fields of the input', async () => {
    const { resolver, raw } = createResolver([{ id: '101' }]);

    await expect(resolver.fetchBankEagleIds({ characterType, foxIds: ['f1'] })).resolves.toEqual(['101']);
    expect(raw).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('eagle_id'), [['f1']]);
  });

  it('answers a bank input without any selection without reading the database', async () => {
    const { resolver, fetchQueryResult } = createResolver();

    await expect(resolver.fetchBankEagleIds({ characterType, foxIds: [] })).resolves.toEqual([]);
    await expect(resolver.fetchBankEagleIds({ characterType })).resolves.toEqual([]);
    expect(fetchQueryResult).not.toHaveBeenCalled();
  });

  it('fetches the planning names of one eagle', async () => {
    const { resolver, raw } = createResolver([{ wolfNames: [] }]);

    await expect(resolver.fetchEaglePlanningNames('101')).resolves.toEqual({ wolfNames: [] });
    expect(raw).toHaveBeenCalledExactlyOnceWith(FETCH_EAGLE_PLANNING_NAMES_SQL, ['101']);
  });
});
