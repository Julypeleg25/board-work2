import type { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher';

export interface EntityVersionFetchDependencies {
  readonly databaseQueryFetcher: DatabaseQueryFetcher;
  readonly databaseChangeMonitor: DatabaseChangeMonitor;
}

export type EntityVersionsListener = (
  fetchedVersionByEntityId: ReadonlyMap<string, string>,
  fetchedEntityIds: readonly string[],
) => void;

export type EntityWatchedGetter = (entityId: string) => boolean;
