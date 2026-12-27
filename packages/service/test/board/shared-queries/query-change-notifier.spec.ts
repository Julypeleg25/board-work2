import { describe, expect, it, vi } from 'vitest';
import { FLAT_FIELD } from '../../../src/board/query/query-dependencies.constants';
import type { QueryDependencies } from '../../../src/board/query/query-dependencies.types';
import { QueryChangeNotifier } from '../../../src/board/shared-queries/query-change-notifier';
import { QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { createChange, createNotification } from '../../helpers/test-data';

const createQuery = (flatFields: string[] = [FLAT_FIELD.FANG]) => ({
  queryDependencies: { flatFields: new Set(flatFields), isFilterOptionsQuery: false } as QueryDependencies,
  invalidate: vi.fn(),
});

describe('QueryChangeNotifier', () => {
  it('invalidates a query registered under a changed key', () => {
    const notifier = new QueryChangeNotifier();
    const query = createQuery();
    notifier.registerQuery(query, ['fox:f1']);

    notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f1'] })]));

    expect(query.invalidate).toHaveBeenCalledExactlyOnceWith();
  });

  it('counts every change notification, also one that affects no query', () => {
    const notifier = new QueryChangeNotifier();
    expect(notifier.getChangeNotificationCount()).toBe(0);

    notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f1'] })]));
    notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f2'] })]));

    expect(notifier.getChangeNotificationCount()).toBe(2);
  });

  it('leaves queries registered under other keys alone', () => {
    const notifier = new QueryChangeNotifier();
    const query = createQuery();
    notifier.registerQuery(query, ['fox:f1']);

    notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f2'] })]));

    expect(query.invalidate).not.toHaveBeenCalled();
  });

  it('leaves a query alone when the change touches none of the columns it reads', () => {
    const notifier = new QueryChangeNotifier();
    const query = createQuery([FLAT_FIELD.FANG]);
    notifier.registerQuery(query, ['fox:f1']);

    notifier.notifyAffectedQueries(
      createNotification([createChange({ changeKeys: ['fox:f1'], changedFields: [FLAT_FIELD.REMARK] })]),
    );

    expect(query.invalidate).not.toHaveBeenCalled();
  });

  it('invalidates a query once even when several changes and keys match it', () => {
    const notifier = new QueryChangeNotifier();
    const query = createQuery();
    notifier.registerQuery(query, ['fox:f1', 'eagle:101']);

    notifier.notifyAffectedQueries(
      createNotification([
        createChange({ changeKeys: ['fox:f1', 'eagle:101'] }),
        createChange({ changeKeys: ['fox:f1'] }),
      ]),
    );

    expect(query.invalidate).toHaveBeenCalledTimes(1);
  });

  it('ignores changes that only affect entity data', () => {
    const notifier = new QueryChangeNotifier();
    const query = createQuery();
    notifier.registerQuery(query, ['eagle:101']);

    notifier.notifyAffectedQueries(
      createNotification([
        createChange({ changeKeys: ['eagle:101'], queryImpact: QUERY_IMPACT.ENTITY_DATA }),
      ]),
    );

    expect(query.invalidate).not.toHaveBeenCalled();
  });

  it('stops notifying a query after it is unregistered, without disturbing others on the same key', () => {
    const notifier = new QueryChangeNotifier();
    const removedQuery = createQuery();
    const remainingQuery = createQuery();
    notifier.registerQuery(removedQuery, ['fox:f1']);
    notifier.registerQuery(remainingQuery, ['fox:f1']);

    notifier.unregisterQuery(removedQuery);
    notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f1'] })]));

    expect(removedQuery.invalidate).not.toHaveBeenCalled();
    expect(remainingQuery.invalidate).toHaveBeenCalledTimes(1);
  });

  describe('updateDependencyKeys', () => {
    it('reports new keys and starts notifying under them', () => {
      const notifier = new QueryChangeNotifier();
      const query = createQuery();
      notifier.registerQuery(query, ['preset:p1']);

      expect(notifier.updateDependencyKeys(query, ['preset:p1', 'fox:f9'])).toBe(true);

      notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f9'] })]));
      expect(query.invalidate).toHaveBeenCalledTimes(1);
    });

    it('reports no new keys when the keys are the same', () => {
      const notifier = new QueryChangeNotifier();
      const query = createQuery();
      notifier.registerQuery(query, ['preset:p1', 'fox:f1']);

      expect(notifier.updateDependencyKeys(query, ['fox:f1', 'preset:p1'])).toBe(false);
    });

    it('drops keys that are no longer needed and reports no new keys', () => {
      const notifier = new QueryChangeNotifier();
      const query = createQuery();
      notifier.registerQuery(query, ['preset:p1', 'fox:f1']);

      expect(notifier.updateDependencyKeys(query, ['preset:p1'])).toBe(false);

      notifier.notifyAffectedQueries(createNotification([createChange({ changeKeys: ['fox:f1'] })]));
      expect(query.invalidate).not.toHaveBeenCalled();
    });
  });
});
