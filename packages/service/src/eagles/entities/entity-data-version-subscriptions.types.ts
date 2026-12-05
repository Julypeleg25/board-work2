/** The WebSocket connection that subscribes to entity versions; only its identity is used. */
export type EntitySubscriberSocket = object;

/**
 * The data version a subscriber currently has for an entity: the one it sent when it subscribed, or the last one its
 * stream accepted (accepted, not confirmed as received). A change is pushed only when the database's version differs.
 * `null` means the entity does not exist; `undefined` means the subscriber sent no version.
 */
export type CurrentEntityVersion = string | null | undefined;

/** A connection's entityVersionChanges stream. Its methods never call back into the subscriptions, except `close`. */
export interface EntityVersionUpdateStream {
  /** Keeps the latest version per entity until the stream's reader takes the pending versions. */
  setPendingEntityVersion(entityId: string, version: string | null): void;
  /** Hands the pending versions to a waiting reader as one update; without one, its next read takes them. */
  notifyPendingVersions(): void;
  /** Drops pending versions that are no longer relevant (unsubscribed, or resubscribed with a new client version). */
  removePendingEntityVersions(entityIds: Iterable<string>): void;
  /** Closing calls back `closeUpdateStream`, which then finds nothing left to release. */
  close(): void;
}

/** One connection with an open entityVersionChanges stream and the entity IDs it subscribes to. */
export interface EntityDataVersionSubscriber {
  readonly socket: EntitySubscriberSocket;
  readonly versionStream: EntityVersionUpdateStream;
  /** Every subscribed entity ID, with the version this subscriber currently has (not the database's version). */
  readonly currentVersionsByEntityId: Map<string, CurrentEntityVersion>;
}

/** What one updateEntityVersionSubscriptions call changes for a connection. */
export interface EntitySubscriptionChanges {
  readonly entityIdsToUnsubscribe: ReadonlySet<string>;
  /** New subscriptions, and resubscribed IDs whose sent version replaces the subscriber's current one. */
  readonly currentVersionsToSubscribe: ReadonlyMap<string, CurrentEntityVersion>;
}
