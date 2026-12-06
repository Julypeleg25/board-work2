import type { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import type { EagleEntityRepository } from './eagle-entity.repository';

export interface EntityDataVersionFetchDependencies {
  readonly databaseQueryFetcher: DatabaseQueryFetcher;
  readonly eagleEntityRepository: EagleEntityRepository;
  readonly databaseChangeMonitor: DatabaseChangeMonitor;
  readonly shutdownSignal: AbortSignal;
}

export type EntityDataVersionsListener = (
  versionByEntityId: ReadonlyMap<string, string>,
  entityIds: ReadonlySet<string>,
) => void;

export interface EntityDataVersionsFetch {
  readonly abortController: AbortController;
  readonly fetchPromise: Promise<void>;
}
