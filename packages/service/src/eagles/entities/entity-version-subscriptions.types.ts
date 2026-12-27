export type EntitySubscriberSocket = object;

export type CurrentEntityVersion = string | null | undefined;

export interface EntityVersionChangeListener {
  setPendingEntityVersion(entityId: string, version: string | null): void;
  notifyPendingVersions(): void;
  removePendingEntityVersions(entityIds: Iterable<string>): void;
  close(): void;
}

export interface EntityVersionSubscriber {
  readonly versionChangeListener: EntityVersionChangeListener;
  readonly currentVersionsByEntityId: Map<string, CurrentEntityVersion>;
}
