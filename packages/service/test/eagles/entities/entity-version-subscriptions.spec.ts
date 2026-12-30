import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { GraphQLError } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import type { DatabaseQueryCallback } from '../../../src/database/database-connection.types';
import type { EntityVersionFetchDependencies } from '../../../src/eagles/entities/entity-version-fetcher.types';
import { EntityVersionSubscriptions } from '../../../src/eagles/entities/entity-version-subscriptions';
import { flushPromises } from '../../helpers/flush-promises';
import { createChange } from '../../helpers/test-data';

const createSubscriptions = (initialVersions: Record<string, string> = {}) => {
  const versions = new Map(Object.entries(initialVersions));
  const fetches: (readonly string[])[] = [];
  const state = { isChangePollingAvailable: true };
  const transaction = {
    raw: async (_sql: string, [entityIds]: [readonly string[]]) => {
      fetches.push(entityIds);

      return {
        rows: entityIds.filter((id) => versions.has(id)).map((id) => ({ id, version: versions.get(id)! })),
      };
    },
  } as unknown as Knex.Transaction;
  const dependencies = {
    databaseQueryFetcher: {
      fetchQueryResult: (_queryName: string, queryCallback: DatabaseQueryCallback<Map<string, string>>) =>
        queryCallback(transaction),
    },
    databaseChangeMonitor: { getIsChangePollingAvailable: () => state.isChangePollingAvailable },
  } as unknown as EntityVersionFetchDependencies;
  const subscriptions = new EntityVersionSubscriptions(
    dependencies.databaseQueryFetcher,
    dependencies.databaseChangeMonitor,
  );
  const openStream = (socket: object = {}) => {
    const versionChangeListener = {
      setPendingEntityVersion: vi.fn(),
      notifyPendingVersions: vi.fn(),
      removePendingEntityVersions: vi.fn(),
      close: vi.fn(() => subscriptions.removeUpdateStream(socket)),
    };
    subscriptions.addUpdateStream(socket, versionChangeListener);

    return { socket, versionChangeListener };
  };

  return { subscriptions, versions, fetches, openStream, state };
};

const eagleChanged = (entityId: string, queryImpact: number = QUERY_IMPACT.ENTITY_DATA) =>
  createChange({ changedId: entityId, changeKeys: [`eagle:${entityId}`], queryImpact });

describe('EntityVersionSubscriptions', () => {
  beforeEach(() => Logger.overrideLogger(false));

  describe('updateSubscribedEntities', () => {
    it('requires an open version stream on the same socket', () => {
      const { subscriptions } = createSubscriptions();
      const getStreamRequiredError = (socket: object | undefined) => {
        try {
          subscriptions.updateSubscribedEntities(socket, [{ id: '101' }], []);
        } catch (error) {
          return error;
        }
      };

      for (const socket of [undefined, {}]) {
        const error = getStreamRequiredError(socket);

        expect(error).toBeInstanceOf(GraphQLError);
        expect((error as GraphQLError).extensions.code).toBe('ENTITY_VERSION_CHANGES_STREAM_REQUIRED');
      }
    });

    it('sends the current version of a newly watched entity', async () => {
      const { subscriptions, openStream } = createSubscriptions({ '101': 'v1' });
      const { socket, versionChangeListener } = openStream();

      expect(subscriptions.updateSubscribedEntities(socket, [{ id: '101' }], [])).toBe(1);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', 'v1');
      expect(versionChangeListener.notifyPendingVersions).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the client already has the current version', async () => {
      const { subscriptions, openStream } = createSubscriptions({ '101': 'v1' });
      const { socket, versionChangeListener } = openStream();

      subscriptions.updateSubscribedEntities(socket, [{ id: '101', version: 'v1' }], []);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).not.toHaveBeenCalled();
      expect(versionChangeListener.notifyPendingVersions).not.toHaveBeenCalled();
    });

    it('sends the newer version when the client has an outdated one', async () => {
      const { subscriptions, openStream } = createSubscriptions({ '101': 'v2' });
      const { socket, versionChangeListener } = openStream();

      subscriptions.updateSubscribedEntities(socket, [{ id: '101', version: 'v1' }], []);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', 'v2');
    });

    it('sends a null version for an entity that does not exist, in one notification', async () => {
      const { subscriptions, openStream } = createSubscriptions();
      const { socket, versionChangeListener } = openStream();

      subscriptions.updateSubscribedEntities(socket, [{ id: '404' }, { id: '405', version: 'v1' }], []);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion.mock.calls).toEqual([
        ['404', null],
        ['405', null],
      ]);
      expect(versionChangeListener.notifyPendingVersions).toHaveBeenCalledTimes(1);
    });

    it('fetches all newly watched entities of one request in one query', async () => {
      const { subscriptions, fetches, openStream } = createSubscriptions();
      const { socket } = openStream();

      subscriptions.updateSubscribedEntities(socket, [{ id: '101' }, { id: '102' }], []);
      await flushPromises();

      expect(fetches).toEqual([['101', '102']]);
    });

    it('stops watching unwatched entities and discards their undelivered versions', async () => {
      const { subscriptions, fetches, openStream } = createSubscriptions({ '101': 'v1', '102': 'v1' });
      const { socket, versionChangeListener } = openStream();
      subscriptions.updateSubscribedEntities(socket, [{ id: '101' }, { id: '102' }], []);
      await flushPromises();
      fetches.length = 0;

      expect(subscriptions.updateSubscribedEntities(socket, [], ['101'])).toBe(1);
      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(versionChangeListener.removePendingEntityVersions).toHaveBeenCalledWith(['101']);
      expect(fetches).toEqual([]);
      expect(subscriptions.getEntitySubscriptionCount()).toBe(1);
    });

    it('ignores the fetched version of an entity that was unwatched during the fetch', async () => {
      const { subscriptions, openStream } = createSubscriptions({ '101': 'v1', '102': 'v1' });
      const { socket, versionChangeListener } = openStream();
      subscriptions.updateSubscribedEntities(socket, [{ id: '101' }, { id: '102' }], []);

      subscriptions.updateSubscribedEntities(socket, [], ['102']);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', 'v1');
    });

    it('checks an already watched entity again against the version the client now reports', async () => {
      const { subscriptions, openStream } = createSubscriptions({ '101': 'v2' });
      const { socket, versionChangeListener } = openStream();
      subscriptions.updateSubscribedEntities(socket, [{ id: '101', version: 'v2' }], []);
      await flushPromises();

      expect(subscriptions.updateSubscribedEntities(socket, [{ id: '101', version: 'v1' }], [])).toBe(1);
      await flushPromises();

      expect(versionChangeListener.removePendingEntityVersions).toHaveBeenCalledWith(['101']);
      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', 'v2');
    });

    it('holds the version fetch while change polling is unavailable and runs it when resumed', async () => {
      const { subscriptions, fetches, openStream, state } = createSubscriptions({ '101': 'v1' });
      const { socket, versionChangeListener } = openStream();
      state.isChangePollingAvailable = false;

      subscriptions.updateSubscribedEntities(socket, [{ id: '101' }], []);
      await flushPromises();
      expect(fetches).toEqual([]);

      state.isChangePollingAvailable = true;
      subscriptions.resumePendingFetches();
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', 'v1');
    });
  });

  describe('onDatabaseChanges', () => {
    const watch = async (initialVersions: Record<string, string>, watchedIds: string[]) => {
      const context = createSubscriptions(initialVersions);
      const stream = context.openStream();
      context.subscriptions.updateSubscribedEntities(
        stream.socket,
        watchedIds.map((id) => ({ id, version: initialVersions[id] })),
        [],
      );
      await flushPromises();
      context.fetches.length = 0;

      return { ...context, ...stream };
    };

    it('sends the new version of a changed watched entity', async () => {
      const { subscriptions, versions, fetches, versionChangeListener } = await watch(
        { '101': 'v1', '102': 'v1' },
        ['101', '102'],
      );
      versions.set('101', 'v2');

      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(fetches).toEqual([['101']]);
      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', 'v2');
      expect(versionChangeListener.notifyPendingVersions).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the data of the changed entity turns out to be the same', async () => {
      const { subscriptions, versionChangeListener } = await watch({ '101': 'v1' }, ['101']);

      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).not.toHaveBeenCalled();
    });

    it('sends a null version when a watched entity was deleted', async () => {
      const { subscriptions, versions, versionChangeListener } = await watch({ '101': 'v1' }, ['101']);
      versions.delete('101');

      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(versionChangeListener.setPendingEntityVersion).toHaveBeenCalledExactlyOnceWith('101', null);
    });

    it('ignores changes to entities nobody watches and changes without entity-data impact', async () => {
      const { subscriptions, fetches } = await watch({ '101': 'v1' }, ['101']);

      subscriptions.onDatabaseChanges([eagleChanged('999'), eagleChanged('101', QUERY_IMPACT.BOARD)]);
      await flushPromises();

      expect(fetches).toEqual([]);
    });

    it('rechecks every watched entity when the database reports that all entities may have changed', async () => {
      const { subscriptions, fetches } = await watch({ '101': 'v1', '102': 'v1' }, ['101', '102']);

      subscriptions.onDatabaseChanges([
        createChange({
          kind: CHANGE_KIND.SOURCE_ROW,
          changedId: '0',
          changeKeys: ['entities:*'],
          queryImpact: QUERY_IMPACT.ENTITY_DATA,
        }),
      ]);
      await flushPromises();

      expect(fetches).toEqual([['101', '102']]);
    });

    it('rechecks every watched entity when asked to, as after a polling outage', async () => {
      const { subscriptions, fetches } = await watch({ '101': 'v1', '102': 'v1' }, ['101', '102']);

      subscriptions.requestAllEntityVersions();
      await flushPromises();

      expect(fetches).toEqual([['101', '102']]);
    });
  });

  describe('several sockets', () => {
    it('notifies every socket that watches the changed entity, and only those', async () => {
      const { subscriptions, versions, openStream } = createSubscriptions({ '101': 'v1', '102': 'v1' });
      const first = openStream();
      const second = openStream();
      const third = openStream();
      subscriptions.updateSubscribedEntities(first.socket, [{ id: '101', version: 'v1' }], []);
      subscriptions.updateSubscribedEntities(second.socket, [{ id: '101', version: 'v1' }], []);
      subscriptions.updateSubscribedEntities(third.socket, [{ id: '102', version: 'v1' }], []);
      await flushPromises();
      versions.set('101', 'v2');

      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(first.versionChangeListener.setPendingEntityVersion).toHaveBeenCalledWith('101', 'v2');
      expect(second.versionChangeListener.setPendingEntityVersion).toHaveBeenCalledWith('101', 'v2');
      expect(third.versionChangeListener.notifyPendingVersions).not.toHaveBeenCalled();
      expect(subscriptions.getOpenStreamCount()).toBe(3);
      expect(subscriptions.getEntitySubscriptionCount()).toBe(3);
    });

    it('keeps notifying the remaining socket after another one closed', async () => {
      const { subscriptions, versions, openStream } = createSubscriptions({ '101': 'v1' });
      const closing = openStream();
      const remaining = openStream();
      subscriptions.updateSubscribedEntities(closing.socket, [{ id: '101', version: 'v1' }], []);
      subscriptions.updateSubscribedEntities(remaining.socket, [{ id: '101', version: 'v1' }], []);
      await flushPromises();

      closing.versionChangeListener.close();
      versions.set('101', 'v2');
      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(closing.versionChangeListener.setPendingEntityVersion).not.toHaveBeenCalled();
      expect(remaining.versionChangeListener.setPendingEntityVersion).toHaveBeenCalledWith('101', 'v2');
      expect(subscriptions.getOpenStreamCount()).toBe(1);
      expect(subscriptions.getEntitySubscriptionCount()).toBe(1);
    });
  });

  describe('closing', () => {
    it('forgets a closed socket, so later changes are not fetched for it', async () => {
      const { subscriptions, fetches, openStream } = createSubscriptions({ '101': 'v1' });
      const { socket } = openStream();
      subscriptions.updateSubscribedEntities(socket, [{ id: '101', version: 'v1' }], []);
      await flushPromises();
      fetches.length = 0;

      subscriptions.removeUpdateStream(socket);
      subscriptions.onDatabaseChanges([eagleChanged('101')]);
      await flushPromises();

      expect(subscriptions.getOpenStreamCount()).toBe(0);
      expect(subscriptions.getEntitySubscriptionCount()).toBe(0);
      expect(fetches).toEqual([]);
      expect(() => subscriptions.updateSubscribedEntities(socket, [{ id: '101' }], [])).toThrow(GraphQLError);
    });

    it('closes the previous stream of a socket when the socket opens a new one', async () => {
      const { subscriptions, openStream } = createSubscriptions({ '101': 'v1' });
      const previous = openStream();
      subscriptions.updateSubscribedEntities(previous.socket, [{ id: '101', version: 'v1' }], []);
      await flushPromises();

      const current = openStream(previous.socket);

      expect(previous.versionChangeListener.close).toHaveBeenCalledOnce();
      expect(subscriptions.getOpenStreamCount()).toBe(1);
      expect(subscriptions.getEntitySubscriptionCount()).toBe(0);

      current.versionChangeListener.close();

      expect(subscriptions.getOpenStreamCount()).toBe(0);
    });

    it('closes every open stream on shutdown', async () => {
      const { subscriptions, openStream } = createSubscriptions();
      const first = openStream();
      const second = openStream();

      await subscriptions.stop();

      expect(first.versionChangeListener.close).toHaveBeenCalledTimes(1);
      expect(second.versionChangeListener.close).toHaveBeenCalledTimes(1);
      expect(subscriptions.getOpenStreamCount()).toBe(0);
    });
  });
});
