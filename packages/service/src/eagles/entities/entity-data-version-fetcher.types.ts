import type { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import type { EagleEntityRepository } from './eagle-entity.repository';

export interface EntityDataVersionFetchDependencies {
  readonly databaseQueryFetcher: DatabaseQueryFetcher;
  readonly eagleEntityRepository: EagleEntityRepository;
  readonly databaseChangeMonitor: DatabaseChangeMonitor;
  readonly shutdownSignal: AbortSignal;
}

/**
 * Fetched versions: the content hash of each fetched entity, absent for entities that do not exist. `entityIds` are
 * the fetched IDs still subscribed without interruption since the fetch started.
 */
export type EntityDataVersionsListener = (
  versionByEntityId: ReadonlyMap<string, string>,
  entityIds: ReadonlySet<string>,
) => void;

/** The fetch in progress, kept until its database work has completed, also after cancellation. */
export interface EntityDataVersionsFetch {
  readonly abortController: AbortController;
  readonly fetchPromise: Promise<void>;
}
