import { isQueryImpactedByChange } from '../query-dependencies/query-dependencies.utils';
import { QUERY_IMPACT } from '../../database/change-log/change-event.constants';
import { hasQueryImpact } from '../../database/change-log/change-event.utils';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import type { ChangeNotifiedQuery } from './query-change-notifier.types';

export class QueryChangeNotifier {
  private readonly queriesByDependencyKey = new Map<string, Set<ChangeNotifiedQuery>>();
  private readonly dependencyKeysByQuery = new Map<ChangeNotifiedQuery, readonly string[]>();
  private processedChangeBatchCount = 0;

  getProcessedChangeBatchCount(): number {
    return this.processedChangeBatchCount;
  }

  registerQuery(query: ChangeNotifiedQuery, dependencyKeys: readonly string[]): void {
    for (const dependencyKey of dependencyKeys) {
      let queriesForDependencyKey = this.queriesByDependencyKey.get(dependencyKey);

      if (!queriesForDependencyKey) {
        queriesForDependencyKey = new Set();
        this.queriesByDependencyKey.set(dependencyKey, queriesForDependencyKey);
      }

      queriesForDependencyKey.add(query);
    }

    this.dependencyKeysByQuery.set(query, dependencyKeys);
  }

  unregisterQuery(query: ChangeNotifiedQuery): void {
    for (const dependencyKey of this.dependencyKeysByQuery.get(query)!) {
      const queriesForDependencyKey = this.queriesByDependencyKey.get(dependencyKey)!;

      queriesForDependencyKey.delete(query);
      if (!queriesForDependencyKey.size) this.queriesByDependencyKey.delete(dependencyKey);
    }

    this.dependencyKeysByQuery.delete(query);
  }

  updateDependencyKeys(query: ChangeNotifiedQuery, dependencyKeys: readonly string[]): boolean {
    const currentDependencyKeys = new Set(this.dependencyKeysByQuery.get(query));
    const hasNewDependencyKeys = dependencyKeys.some(
      (dependencyKey) => !currentDependencyKeys.has(dependencyKey),
    );

    if (!hasNewDependencyKeys && dependencyKeys.length === currentDependencyKeys.size) return false;

    this.unregisterQuery(query);
    this.registerQuery(query, dependencyKeys);

    return hasNewDependencyKeys;
  }

  notifyImpactedQueries(changes: readonly ChangeEvent[]): void {
    this.processedChangeBatchCount += 1;

    const impactedQueries = new Set<ChangeNotifiedQuery>();

    for (const change of changes) {
      if (!hasQueryImpact(change, QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS)) continue;

      for (const changeKey of change.changeKeys) {
        for (const query of this.queriesByDependencyKey.get(changeKey) ?? []) {
          if (!impactedQueries.has(query) && isQueryImpactedByChange(change, query.queryDependencies)) {
            impactedQueries.add(query);
          }
        }
      }
    }

    for (const query of impactedQueries) query.invalidate();
  }
}
