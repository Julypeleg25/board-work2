import { doesChangeAffectQuery } from '../query/query-dependencies.utils';
import { AFFECTED_QUERY_TYPE } from '../../database/change-log/change-event.constants';
import type { DatabaseChangeNotification } from '../../database/change-log/change-event.types';
import type { ChangeNotifiedQuery } from './query-change-notifier.types';

export class QueryChangeNotifier {
  private readonly queriesByDependencyKey = new Map<string, Set<ChangeNotifiedQuery>>();
  private readonly dependencyKeysByQuery = new Map<ChangeNotifiedQuery, readonly string[]>();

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
    const dependencyKeys = this.dependencyKeysByQuery.get(query);
    if (!dependencyKeys) return;

    this.dependencyKeysByQuery.delete(query);

    for (const dependencyKey of dependencyKeys) {
      const queriesForDependencyKey = this.queriesByDependencyKey.get(dependencyKey);
      queriesForDependencyKey?.delete(query);

      if (!queriesForDependencyKey?.size) this.queriesByDependencyKey.delete(dependencyKey);
    }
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
    const affectedQueries = new Set<ChangeNotifiedQuery>();

    for (const change of notification.changes) {
      if (
        !change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.BOARD) &&
        !change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.FILTER_OPTIONS)
      ) {
        continue;
      }

      for (const query of this.getQueriesForChangeKeys(change.changeKeys)) {
        if (!affectedQueries.has(query) && doesChangeAffectQuery(change, query.queryDependencies)) {
          affectedQueries.add(query);
        }
      }
    }

    for (const query of affectedQueries) query.invalidate(notification.requiredWalPosition);
  }

  private getQueriesForChangeKeys(changeKeys: readonly string[]): Set<ChangeNotifiedQuery> {
    const queriesForChangeKeys = new Set<ChangeNotifiedQuery>();

    for (const changeKey of changeKeys) {
      for (const query of this.queriesByDependencyKey.get(changeKey) ?? []) {
        queriesForChangeKeys.add(query);
      }
    }

    return queriesForChangeKeys;
  }
}
