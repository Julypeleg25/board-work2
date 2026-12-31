import type { QueryDependencies } from '../query-dependencies/query-dependencies.types';

export interface ChangeNotifiedQuery {
  readonly queryDependencies: QueryDependencies;
  invalidate(): void;
}
