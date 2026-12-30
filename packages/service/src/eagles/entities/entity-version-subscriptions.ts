import type { EntityVersionSubscriptionInput } from '@herd/models';
import { Injectable } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher';
import { CHANGE_KIND, QUERY_IMPACT } from '../../database/change-log/change-event.constants';
import { hasQueryImpact } from '../../database/change-log/change-event.utils';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import { ALL_ENTITIES_KEY } from './entity-version-subscriptions.constants';
import { EntityVersionFetcher } from './entity-version-fetcher';
import type {
  EntityVersionSubscriber,
  EntitySubscriberSocket,
  EntityVersionChangeListener,
  KnownEntityVersion,
} from './entity-version-subscriptions.types';

@Injectable()
export class EntityVersionSubscriptions {
  private readonly subscribersBySocket = new Map<EntitySubscriberSocket, EntityVersionSubscriber>();
  private readonly subscribersByEntityId = new Map<string, Set<EntityVersionSubscriber>>();
  private readonly versionFetcher: EntityVersionFetcher;

  constructor(databaseQueryFetcher: DatabaseQueryFetcher, databaseChangeMonitor: DatabaseChangeMonitor) {
    this.versionFetcher = new EntityVersionFetcher(
      { databaseQueryFetcher, databaseChangeMonitor },
      (fetchedVersionByEntityId, fetchedEntityIds) =>
        this.sendChangedEntityVersionsToSubscribers(fetchedVersionByEntityId, fetchedEntityIds),
      (entityId) => this.subscribersByEntityId.has(entityId),
    );
  }

  getOpenStreamCount(): number {
    return this.subscribersBySocket.size;
  }

  getEntitySubscriptionCount(): number {
    let count = 0;

    for (const subscriber of this.subscribersBySocket.values()) {
      count += subscriber.knownVersionByEntityId.size;
    }

    return count;
  }

  addUpdateStream(socket: EntitySubscriberSocket, versionChangeListener: EntityVersionChangeListener): void {
    this.subscribersBySocket.get(socket)?.versionChangeListener.close();

    this.subscribersBySocket.set(socket, {
      versionChangeListener,
      knownVersionByEntityId: new Map(),
    });
  }

  removeUpdateStream(socket: EntitySubscriberSocket): void {
    const subscriber = this.subscribersBySocket.get(socket)!;

    this.subscribersBySocket.delete(socket);

    for (const entityId of subscriber.knownVersionByEntityId.keys()) {
      this.removeEntitySubscriber(entityId, subscriber);
    }
  }

  updateSubscribedEntities(
    socket: EntitySubscriberSocket | undefined,
    entitiesToWatch: readonly EntityVersionSubscriptionInput[],
    entityIdsToUnwatch: readonly string[],
  ): number {
    const subscriber = socket && this.subscribersBySocket.get(socket);

    if (!subscriber) {
      throw new GraphQLError(
        'Open an entityVersionChanges stream on this same socket before changing subscribed entity IDs',
        { extensions: { code: 'ENTITY_VERSION_CHANGES_STREAM_REQUIRED' } },
      );
    }

    const entityIdsToWatch = entitiesToWatch.map(({ id }) => id);

    subscriber.versionChangeListener.removePendingEntityVersions(entityIdsToUnwatch);
    subscriber.versionChangeListener.removePendingEntityVersions(entityIdsToWatch);

    for (const entityId of entityIdsToUnwatch) {
      subscriber.knownVersionByEntityId.delete(entityId);
      this.removeEntitySubscriber(entityId, subscriber);
    }

    for (const { id, version } of entitiesToWatch) this.addEntitySubscriber(subscriber, id, version);

    this.versionFetcher.requestEntityVersions(entityIdsToWatch);

    return subscriber.knownVersionByEntityId.size;
  }

  onDatabaseChanges(changes: readonly ChangeEvent[]): void {
    const changedEntityIds = new Set<string>();

    for (const change of changes) {
      if (!hasQueryImpact(change, QUERY_IMPACT.ENTITY_DATA)) continue;

      if (change.kind === CHANGE_KIND.SOURCE_ROW && change.changeKeys.includes(ALL_ENTITIES_KEY)) {
        this.requestAllEntityVersions();

        return;
      }

      if (change.kind === CHANGE_KIND.EAGLE && this.subscribersByEntityId.has(change.changedId)) {
        changedEntityIds.add(change.changedId);
      }
    }

    this.versionFetcher.requestEntityVersions(changedEntityIds);
  }

  requestAllEntityVersions(): void {
    this.versionFetcher.requestEntityVersions(this.subscribersByEntityId.keys());
  }

  resumePendingFetches(): void {
    this.versionFetcher.fetchIfRequired();
  }

  stop(): Promise<void> {
    const fetcherStopped = this.versionFetcher.stop();

    for (const { versionChangeListener } of this.subscribersBySocket.values()) versionChangeListener.close();

    return fetcherStopped;
  }

  private addEntitySubscriber(
    subscriber: EntityVersionSubscriber,
    entityId: string,
    knownVersion: KnownEntityVersion,
  ): void {
    let subscribers = this.subscribersByEntityId.get(entityId);
    if (!subscribers) {
      subscribers = new Set();
      this.subscribersByEntityId.set(entityId, subscribers);
    }

    subscribers.add(subscriber);
    subscriber.knownVersionByEntityId.set(entityId, knownVersion);
  }

  private removeEntitySubscriber(entityId: string, subscriber: EntityVersionSubscriber): void {
    const subscribers = this.subscribersByEntityId.get(entityId);
    if (!subscribers?.delete(subscriber) || subscribers.size) return;

    this.subscribersByEntityId.delete(entityId);
  }

  private sendChangedEntityVersionsToSubscribers(
    fetchedVersionByEntityId: ReadonlyMap<string, string>,
    fetchedEntityIds: readonly string[],
  ): void {
    const changedSubscribers = new Set<EntityVersionSubscriber>();

    for (const entityId of fetchedEntityIds) {
      const subscribers = this.subscribersByEntityId.get(entityId);
      if (!subscribers) continue;

      const version = fetchedVersionByEntityId.get(entityId) ?? null;

      for (const subscriber of subscribers) {
        if (subscriber.knownVersionByEntityId.get(entityId) === version) continue;

        changedSubscribers.add(subscriber);
        subscriber.versionChangeListener.setPendingEntityVersion(entityId, version);
        subscriber.knownVersionByEntityId.set(entityId, version);
      }
    }

    for (const subscriber of changedSubscribers) subscriber.versionChangeListener.notifyPendingVersions();
  }
}
