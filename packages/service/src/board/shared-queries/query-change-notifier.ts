import { doesChangeAffectQuery } from '../query/query-dependencies.utils';
import { AFFECTED_RESULT } from '../../database/change-log/change-event.constants';
import type { ChangeBatch, ChangeEvent } from '../../database/change-log/change-event.types';
import type { QueryChangeListener } from './query-change-notifier.types';

/**
 * Identifies shared queries affected by database changes and notifies them. Dependency keys identify matching
 * queries; dependency predicates determine which matching queries are affected.
 */
export class QueryChangeNotifier {
  private readonly queriesByDependencyKey = new Map<string, Set<QueryChangeListener>>();
  /** Supplied keys are unique and retained by reference; callers must not mutate them. */
  private readonly dependencyKeysByQuery = new Map<QueryChangeListener, readonly string[]>();

  registerQuery(query: QueryChangeListener, dependencyKeys: readonly string[]): void {
    this.registerDependencyKeys(query, dependencyKeys);
  }

  unregisterQuery(query: QueryChangeListener): void {
    const dependencyKeys = this.dependencyKeysByQuery.get(query);
    if (!dependencyKeys) return;

    this.dependencyKeysByQuery.delete(query);

    for (const dependencyKey of dependencyKeys) {
      const queriesForKey = this.queriesByDependencyKey.get(dependencyKey);
      queriesForKey?.delete(query);

      if (!queriesForKey?.size) this.queriesByDependencyKey.delete(dependencyKey);
    }
  }

  /**
   * Updates the registered dependency keys and returns whether any previously absent keys were introduced.
   */
  updateDependencyKeys(query: QueryChangeListener, dependencyKeys: readonly string[]): boolean {
    const currentDependencyKeys = new Set(this.dependencyKeysByQuery.get(query));
    const hasNewDependencyKeys = dependencyKeys.some(
      (dependencyKey) => !currentDependencyKeys.has(dependencyKey),
    );

    if (!hasNewDependencyKeys && dependencyKeys.length === currentDependencyKeys.size) return false;

    this.unregisterQuery(query);
    this.registerDependencyKeys(query, dependencyKeys);

    return hasNewDependencyKeys;
  }

  /** Identifies affected queries and notifies them of the database changes. */
  notifyAffectedQueries(batch: ChangeBatch): void {
    const changesByAffectedQuery = new Map<QueryChangeListener, ChangeEvent[]>();

    for (const change of batch.changes) {
      // Changes affecting only entity data belong to entity-version subscriptions.
      if (
        !change.affectedResults.includes(AFFECTED_RESULT.BOARD) &&
        !change.affectedResults.includes(AFFECTED_RESULT.FILTER_OPTIONS)
      ) {
        continue;
      }

      for (const query of this.getQueriesMatchingChangeKeys(change.changeKeys)) {
        if (!doesChangeAffectQuery(change, query.queryDependencies)) continue;

        const affectingChanges = changesByAffectedQuery.get(query);

        if (affectingChanges) affectingChanges.push(change);
        else changesByAffectedQuery.set(query, [change]);
      }
    }

    for (const [query, affectingChanges] of changesByAffectedQuery) {
      query.invalidate(batch.requiredWalPosition, affectingChanges);
    }
  }

  private getQueriesMatchingChangeKeys(changeKeys: readonly string[]): Set<QueryChangeListener> {
    const queriesMatchingChangeKeys = new Set<QueryChangeListener>();

    for (const changeKey of changeKeys) {
      for (const query of this.queriesByDependencyKey.get(changeKey) ?? []) {
        queriesMatchingChangeKeys.add(query);
      }
    }

    return queriesMatchingChangeKeys;
  }

  private registerDependencyKeys(query: QueryChangeListener, dependencyKeys: readonly string[]): void {
    for (const dependencyKey of dependencyKeys) {
      let queriesForKey = this.queriesByDependencyKey.get(dependencyKey);

      if (!queriesForKey) {
        queriesForKey = new Set();
        this.queriesByDependencyKey.set(dependencyKey, queriesForKey);
      }

      queriesForKey.add(query);
    }

    this.dependencyKeysByQuery.set(query, dependencyKeys);
  }
}
