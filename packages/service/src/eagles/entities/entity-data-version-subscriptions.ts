import type { EntityVersionSubscriptionRequest } from '@herd/contract';
import { AFFECTED_QUERY_TYPE, CHANGE_KIND } from '../../database/change-log/change-event.constants';
import type { DatabaseChangeNotification } from '../../database/change-log/change-event.types';
import { ALL_ENTITIES_KEY } from '../../board/query/selection-keys.constants';
import type { WalPosition } from '../../database/wal/wal-position.types';
import { EntityDataVersionFetcher } from './entity-data-version-fetcher';
import type { EntityDataVersionFetchDependencies } from './entity-data-version-fetcher.types';
import {
  EntityVersionStreamAlreadyActiveError,
  EntityVersionStreamRequiredError,
} from './entity-data-version-subscriptions.errors';
import type {
  EntityDataVersionSubscriber,
  EntitySubscriberSocket,
  EntityVersionUpdateStream,
  CurrentEntityVersion,
} from './entity-data-version-subscriptions.types';
import { getEntitySubscriptionChanges } from './entity-data-version-subscriptions.utils';

export class EntityDataVersionSubscriptions {
  private readonly subscribersBySocket = new Map<EntitySubscriberSocket, EntityDataVersionSubscriber>();
  private readonly subscribersByEntityId = new Map<string, Set<EntityDataVersionSubscriber>>();
  private readonly versionFetcher: EntityDataVersionFetcher;
  private shutdownPromise?: Promise<void>;

  constructor(fetchDependencies: EntityDataVersionFetchDependencies) {
    this.versionFetcher = new EntityDataVersionFetcher(fetchDependencies, (versionByEntityId, entityIds) =>
      this.notifyChangedVersions(versionByEntityId, entityIds),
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
    if (this.shutdownPromise) {
      throw new Error('Entity data version subscriptions are shutting down');
    }
    if (this.subscribersBySocket.has(socket)) {
      throw new EntityVersionStreamAlreadyActiveError(
        'An entity-version changes stream is already active on this socket',
      );
    }
    this.subscribersBySocket.set(socket, {
      socket,
      versionStream,
      currentVersionsByEntityId: new Map(),
    });
  }

  closeUpdateStream(socket: EntitySubscriberSocket, versionStream?: EntityVersionUpdateStream): void {
    const subscriber = this.subscribersBySocket.get(socket);
    if (!subscriber || (versionStream && subscriber.versionStream !== versionStream)) return;
    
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
      throw new EntityVersionStreamRequiredError(
        'Open an entityVersionChanges stream on this same socket before changing subscribed entity IDs',
      );
    }

    const changes = getEntitySubscriptionChanges(
      subscriber.currentVersionsByEntityId,
      entitiesToSubscribe,
      entityIdsToUnsubscribe,
    );
    subscriber.versionStream.removePendingEntityVersions(changes.entityIdsToUnsubscribe);
    subscriber.versionStream.removePendingEntityVersions(changes.currentVersionsToSubscribe.keys());
    
    for (const entityId of changes.entityIdsToUnsubscribe) {
      subscriber.currentVersionsByEntityId.delete(entityId);
      this.removeEntitySubscriber(entityId, subscriber);
    }
    for (const [entityId, currentVersion] of changes.currentVersionsToSubscribe) {
      this.addEntitySubscriber(subscriber, entityId, currentVersion);
    }
    
    this.versionFetcher.requestEntityDataVersions(changes.currentVersionsToSubscribe.keys());

    return subscriber.currentVersionsByEntityId.size;
  }

  onDatabaseChanges(notification: DatabaseChangeNotification): void {
    const changedEntityIds = new Set<string>();

    for (const change of notification.changes) {
      if (!change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.ENTITY_DATA)) continue;

      if (change.kind === CHANGE_KIND.SOURCE_ROW && change.changeKeys.includes(ALL_ENTITIES_KEY)) {
        this.invalidateAllEntityDataVersions(notification.requiredWalPosition);

        return;
      }

      if (change.kind === CHANGE_KIND.EAGLE && this.subscribersByEntityId.has(change.entityId)) {
        changedEntityIds.add(change.entityId);
      }
    }
   
    this.versionFetcher.requestEntityDataVersions(changedEntityIds, notification.requiredWalPosition);
  }

  invalidateAllEntityDataVersions(requiredWalPosition: WalPosition): void {
    this.versionFetcher.requestEntityDataVersions(this.subscribersByEntityId.keys(), requiredWalPosition);
  }

  resumePendingFetch(): void {
    this.versionFetcher.resumePendingFetch();
  }

  getLatestVersionWalPosition(): WalPosition | undefined {
    return this.versionFetcher.getLatestVersionWalPosition();
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.shutdownPromise = this.versionFetcher.stop();

    for (const socket of this.subscribersBySocket.keys()) this.closeUpdateStream(socket);

    return this.shutdownPromise;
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
      const subscribers = this.subscribersByEntityId.get(entityId);
      if (!subscribers) continue;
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
