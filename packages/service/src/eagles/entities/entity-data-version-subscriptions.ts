import type { EntityVersionSubscriptionRequest } from '@herd/contract';
import { Inject, Injectable } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../app/eagles.tokens';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { EagleEntityRepository } from './eagle-entity.repository';
import { CHANGE_KIND, QUERY_IMPACT } from '../../database/change-log/change-event.constants';
import { isImpactedByChange } from '../../database/change-log/change-event.utils';
import type { DatabaseChangeNotification } from '../../database/change-log/change-event.types';
import { ALL_ENTITIES_KEY } from '../../board/query/selection-keys.constants';
import { EntityDataVersionFetcher } from './entity-data-version-fetcher';
import type {
  EntityDataVersionSubscriber,
  EntitySubscriberSocket,
  EntityVersionUpdateStream,
  CurrentEntityVersion,
} from './entity-data-version-subscriptions.types';

@Injectable()
export class EntityDataVersionSubscriptions {
  private readonly subscribersBySocket = new Map<EntitySubscriberSocket, EntityDataVersionSubscriber>();
  private readonly subscribersByEntityId = new Map<string, Set<EntityDataVersionSubscriber>>();
  private readonly versionFetcher: EntityDataVersionFetcher;

  constructor(
    databaseQueryFetcher: DatabaseQueryFetcher,
    eagleEntityRepository: EagleEntityRepository,
    databaseChangeMonitor: DatabaseChangeMonitor,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) shutdownSignal: AbortSignal,
  ) {
    this.versionFetcher = new EntityDataVersionFetcher(
      { databaseQueryFetcher, eagleEntityRepository, databaseChangeMonitor, shutdownSignal },
      (versionByEntityId, entityIds) => this.notifyChangedVersions(versionByEntityId, entityIds),
    );
  }

  get openStreamCount(): number {
    return this.subscribersBySocket.size;
  }

  get entitySubscriptionCount(): number {
    let count = 0;

    for (const subscriber of this.subscribersBySocket.values()) {
      count += subscriber.currentVersionsByEntityId.size;
    }

    return count;
  }

  openUpdateStream(socket: EntitySubscriberSocket, versionStream: EntityVersionUpdateStream): void {
    this.subscribersBySocket.set(socket, {
      versionStream,
      currentVersionsByEntityId: new Map(),
    });
  }

  closeUpdateStream(socket: EntitySubscriberSocket): void {
    const subscriber = this.subscribersBySocket.get(socket);
    if (!subscriber) return;

    this.subscribersBySocket.delete(socket);

    for (const entityId of subscriber.currentVersionsByEntityId.keys()) {
      this.removeEntitySubscriber(entityId, subscriber);
    }

    subscriber.versionStream.close();
  }

  updateSubscribedEntities(
    socket: EntitySubscriberSocket | undefined,
    entitiesToSubscribe: readonly EntityVersionSubscriptionRequest[],
    entityIdsToUnsubscribe: readonly string[],
  ): number {
    const subscriber = !socket ? undefined : this.subscribersBySocket.get(socket);

    if (!subscriber) {
      throw new GraphQLError(
        'Open an entityVersionChanges stream on this same socket before changing subscribed entity IDs',
        { extensions: { code: 'ENTITY_VERSION_CHANGES_STREAM_REQUIRED' } },
      );
    }

    const entityIdsToSubscribe = entitiesToSubscribe.map(({ id }) => id);

    subscriber.versionStream.removePendingEntityVersions(entityIdsToUnsubscribe);
    subscriber.versionStream.removePendingEntityVersions(entityIdsToSubscribe);

    for (const entityId of entityIdsToUnsubscribe) {
      subscriber.currentVersionsByEntityId.delete(entityId);
      this.removeEntitySubscriber(entityId, subscriber);
    }

    for (const { id, version } of entitiesToSubscribe) this.addEntitySubscriber(subscriber, id, version);

    this.versionFetcher.requestEntityDataVersions(entityIdsToSubscribe);

    return subscriber.currentVersionsByEntityId.size;
  }

  onDatabaseChanges(notification: DatabaseChangeNotification): void {
    const changedEntityIds = new Set<string>();

    for (const change of notification.changes) {
      if (!isImpactedByChange(QUERY_IMPACT.ENTITY_DATA, change)) continue;

      if (change.kind === CHANGE_KIND.SOURCE_ROW && change.changeKeys.includes(ALL_ENTITIES_KEY)) {
        this.versionFetcher.requestEntityDataVersions(this.subscribersByEntityId.keys());

        return;
      }

      if (change.kind === CHANGE_KIND.EAGLE && this.subscribersByEntityId.has(change.entityId)) {
        changedEntityIds.add(change.entityId);
      }
    }

    this.versionFetcher.requestEntityDataVersions(changedEntityIds);
  }

  resumePendingFetch(): void {
    this.versionFetcher.resumePendingFetch();
  }

  shutdown(): Promise<void> {
    const fetcherStopped = this.versionFetcher.stop();

    for (const socket of this.subscribersBySocket.keys()) this.closeUpdateStream(socket);

    return fetcherStopped;
  }

  private addEntitySubscriber(
    subscriber: EntityDataVersionSubscriber,
    entityId: string,
    currentVersion: CurrentEntityVersion,
  ): void {
    let subscribers = this.subscribersByEntityId.get(entityId);
    if (!subscribers) {
      subscribers = new Set();
      this.subscribersByEntityId.set(entityId, subscribers);
    }

    subscribers.add(subscriber);
    subscriber.currentVersionsByEntityId.set(entityId, currentVersion);
  }

  private removeEntitySubscriber(entityId: string, subscriber: EntityDataVersionSubscriber): void {
    const subscribers = this.subscribersByEntityId.get(entityId);
    if (!subscribers?.delete(subscriber) || subscribers.size) return;

    this.subscribersByEntityId.delete(entityId);
    this.versionFetcher.removePendingEntity(entityId);
  }

  private notifyChangedVersions(
    versionByEntityId: ReadonlyMap<string, string>,
    entityIds: ReadonlySet<string>,
  ): void {
    const changedSubscribers = new Set<EntityDataVersionSubscriber>();

    for (const entityId of entityIds) {
      const subscribers = this.subscribersByEntityId.get(entityId)!;
      const version = versionByEntityId.get(entityId) ?? null;

      for (const subscriber of subscribers) {
        if (subscriber.currentVersionsByEntityId.get(entityId) === version) continue;

        changedSubscribers.add(subscriber);
        subscriber.versionStream.setPendingEntityVersion(entityId, version);
        subscriber.currentVersionsByEntityId.set(entityId, version);
      }
    }

    for (const subscriber of changedSubscribers) subscriber.versionStream.notifyPendingVersions();
  }
}
