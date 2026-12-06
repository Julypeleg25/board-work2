export type EntitySubscriberSocket = object;

export type CurrentEntityVersion = string | null | undefined;

export interface EntityVersionUpdateStream {
  setPendingEntityVersion(entityId: string, version: string | null): void;
  notifyPendingVersions(): void;
  removePendingEntityVersions(entityIds: Iterable<string>): void;
  close(): void;
}

export interface EntityDataVersionSubscriber {
  readonly socket: EntitySubscriberSocket;
  readonly versionStream: EntityVersionUpdateStream;
  readonly currentVersionsByEntityId: Map<string, CurrentEntityVersion>;
}

export interface EntitySubscriptionChanges {
  readonly entityIdsToUnsubscribe: ReadonlySet<string>;
  readonly currentVersionsToSubscribe: ReadonlyMap<string, CurrentEntityVersion>;
}
