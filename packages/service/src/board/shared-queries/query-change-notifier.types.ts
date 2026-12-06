import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';

export interface ChangeNotifiedQuery {
  readonly queryDependencies: QueryDependencies;
  invalidate(requiredWalPosition: WalPosition): void;
}
