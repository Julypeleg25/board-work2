import type { BoardFilters } from '@herd/models';

export interface TimeCriticalBoardFilters extends BoardFilters {
  readonly isTimeCritical: boolean;
}
