import { isQueryAffectedByChange } from '../query/query-dependencies.utils';
import { QUERY_IMPACT } from '../../database/change-log/change-event.constants';
import { isImpactedByChange } from '../../database/change-log/change-event.utils';
import type { DatabaseChangeNotification } from '../../database/change-log/change-event.types';
import type { ChangeNotifiedQuery } from './query-change-notifier.types';

export class QueryChangeNotifier {
  private readonly queriesByDependencyKey = new Map<string, Set<ChangeNotifiedQuery>>();
  private readonly dependencyKeysByQuery = new Map<ChangeNotifiedQuery, readonly string[]>();
  private changeNotificationCount = 0;

  getChangeNotificationCount(): number {
    return this.changeNotificationCount;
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

  notifyAffectedQueries(notification: DatabaseChangeNotification): void {
    this.changeNotificationCount += 1;

    const affectedQueries = new Set<ChangeNotifiedQuery>();

    for (const change of notification.changes) {
      if (!isImpactedByChange(QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS, change)) continue;

      for (const changeKey of change.changeKeys) {
        for (const query of this.queriesByDependencyKey.get(changeKey) ?? []) {
          if (!affectedQueries.has(query) && isQueryAffectedByChange(change, query.queryDependencies)) {
            affectedQueries.add(query);
          }
        }
      }
    }

    for (const query of affectedQueries) query.invalidate();
  }
}
