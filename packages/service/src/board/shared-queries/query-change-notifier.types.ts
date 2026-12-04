import type { ChangeEvent } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';

/** The shared-query contract used to identify and notify affected queries. */
export interface QueryChangeListener {
  readonly queryDependencies: QueryDependencies;
  /**
   * The next fetch must include at least this position. `changes` are the changes of one batch that affect the
   * query; without them anything may have changed.
   */
  invalidate(requiredWalPosition: WalPosition, changes?: readonly ChangeEvent[]): void;
}
