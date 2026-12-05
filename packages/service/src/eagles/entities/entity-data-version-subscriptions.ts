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

/**
 * Which entity IDs each connection subscribes to, and its entityVersionChanges stream. When an entity's data version differs
 * from the one its client is expected to have, the new version is passed to that client's stream. One fetcher
 * fetches the versions for all connections.
 */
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

  /** Metrics only. */
  get openStreamCount(): number {
    return this.subscribersBySocket.size;
  }

  /** Metrics only: entity-to-connection subscriptions; an entity subscribed by two connections counts twice. */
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

  /**
   * Closes the socket's stream and drops all its entity subscriptions. A stream may release only its own
   * registration, so an old or unregistered `versionStream` never closes a newer one. The subscriber is removed
   * before its stream closes, so the stream's close callback finds nothing left to release.
   */
  closeUpdateStream(socket: EntitySubscriberSocket, versionStream?: EntityVersionUpdateStream): void {
    const subscriber = this.subscribersBySocket.get(socket);
    if (!subscriber || (versionStream && subscriber.versionStream !== versionStream)) return;
    
    this.subscribersBySocket.delete(socket);
    
    for (const entityId of subscriber.currentVersionsByEntityId.keys()) {
      this.removeEntitySubscriber(entityId, subscriber);
    }

    subscriber.versionStream.close();
  }

  /**
   * Applies one subscription change for a socket with an open stream. Returns how many distinct entity IDs the
   * connection subscribes to afterwards.
   */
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
    // Pending versions of unsubscribed IDs must not be sent; resubscribed IDs start again from the client's version.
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

  /**
   * Subscribed eagles whose entity data may have changed are fetched again from a snapshot including the updates. A
   * table-wide entity-data event (written when the flat table was rebuilt) names no eagle: every subscribed entity
   * is fetched again.
   */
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

  /** Every subscribed entity is fetched again from a snapshot including this position; expected versions are kept. */
  invalidateAllEntityDataVersions(requiredWalPosition: WalPosition): void {
    this.versionFetcher.requestEntityDataVersions(this.subscribersByEntityId.keys(), requiredWalPosition);
  }

  resumePendingFetch(): void {
    this.versionFetcher.resumePendingFetch();
  }

  /**
   * A minimum position for documents fetched for clients: at least as recent as the latest processed versions, not
   * necessarily the exact documents those versions describe.
   */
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

  /** The last subscriber of an entity also removes it from the pending and active fetches. */
  private removeEntitySubscriber(entityId: string, subscriber: EntityDataVersionSubscriber): void {
    const subscribers = this.subscribersByEntityId.get(entityId);
    if (!subscribers?.delete(subscriber) || subscribers.size) return;
   
    this.subscribersByEntityId.delete(entityId);
    this.versionFetcher.removePendingEntity(entityId);
  }

  /**
   * Adds each changed version to the stream of every subscriber expecting another one, then notifies each affected
   * stream once, so a waiting reader receives them as one update. Nothing here closes a stream, and a closed stream is
   * never registered, so the subscriber collections do not change while they are iterated.
   */
  private notifyChangedVersions(
    versionByEntityId: ReadonlyMap<string, string>,
    entityIds: ReadonlySet<string>,
  ): void {
    const changedSubscribers = new Set<EntityDataVersionSubscriber>();

    for (const entityId of entityIds) {
      const subscribers = this.subscribersByEntityId.get(entityId);
      if (!subscribers) continue;
      // A requested entity without a hash no longer exists.
      const version = versionByEntityId.get(entityId) ?? null;

      for (const subscriber of subscribers) {
        if (subscriber.currentVersionsByEntityId.get(entityId) === version) continue;
   
        changedSubscribers.add(subscriber);
        subscriber.versionStream.setPendingEntityVersion(entityId, version);
        // Accepted, not confirmed: the client receives it, or reconnects and subscribes again.
        subscriber.currentVersionsByEntityId.set(entityId, version);
      }
    }

    for (const subscriber of changedSubscribers) subscriber.versionStream.notifyPendingVersions();
  }
}
