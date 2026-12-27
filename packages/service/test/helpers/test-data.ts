import {
  DEFAULT_SORT,
  HerdEnvironment,
  type BoardCountQuery,
  type BoardQuery,
  type FilterOptions,
} from '@herd/contract';
import { CHANGE_KIND, QUERY_IMPACT } from '../../src/database/change-log/change-event.constants';
import type { ChangeEvent } from '../../src/database/change-log/change-event.types';

export const EMPTY_FILTER_OPTIONS: FilterOptions = {
  otters: [],
  fangs: [],
  tangles: [],
  tangleReasons: [],
  wolves: [],
  hawks: [],
  boars: [],
};

export const createChange = (overrides: Partial<ChangeEvent> = {}): ChangeEvent => ({
  kind: CHANGE_KIND.EAGLE,
  changedId: '101',
  changeKeys: ['eagle:101'],
  queryImpact: QUERY_IMPACT.BOARD | QUERY_IMPACT.ENTITY_DATA,
  changedFields: null,
  sourceTable: null,
  ...overrides,
});

export const createCountQuery = (overrides: Partial<BoardCountQuery> = {}): BoardCountQuery => ({
  herdEnvironment: HerdEnvironment.LIVE,
  selection: { foxIds: ['fox-1'] },
  filters: {},
  ...overrides,
});

export const createBoardQuery = (overrides: Partial<BoardQuery> = {}): BoardQuery => ({
  ...createCountQuery(),
  groupBy: [],
  sort: DEFAULT_SORT,
  ...overrides,
});
