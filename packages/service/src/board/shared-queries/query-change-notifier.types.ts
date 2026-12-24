import type { QueryDependencies } from '../query/query-dependencies.types';

export interface ChangeNotifiedQuery {
  readonly queryDependencies: QueryDependencies;
  invalidate(): void;
}
