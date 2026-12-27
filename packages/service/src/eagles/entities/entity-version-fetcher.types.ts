import type { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import type { EagleEntityRepository } from './eagle-entity.repository';

export interface EntityVersionFetchDependencies {
  readonly databaseQueryFetcher: DatabaseQueryFetcher;
  readonly eagleEntityRepository: EagleEntityRepository;
  readonly databaseChangeMonitor: DatabaseChangeMonitor;
  readonly shutdownSignal: AbortSignal;
}

export type EntityVersionsListener = (
  versionByEntityId: ReadonlyMap<string, string>,
  entityIds: ReadonlySet<string>,
) => void;
