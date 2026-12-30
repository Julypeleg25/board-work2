export type EntitySubscriberSocket = object;

export type KnownEntityVersion = string | null | undefined;

export interface EntityVersionStream {
  setPendingEntityVersion(entityId: string, version: string | null): void;
  notifyPendingVersions(): void;
  removePendingEntityVersions(entityIds: Iterable<string>): void;
  close(): void;
}

export interface EntityVersionSubscriber {
  readonly versionStream: EntityVersionStream;
  readonly knownVersionByEntityId: Map<string, KnownEntityVersion>;
}
