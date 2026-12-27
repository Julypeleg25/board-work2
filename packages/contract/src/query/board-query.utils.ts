import type {
  BoardCountQuery,
  BoardQuery,
  Filters,
  FiltersWithTimeCritical,
  Selection,
} from '../models/board-query';

export const hasSelectionFields = (selection: Selection): boolean => {
  return Boolean(
    selection.foxIds?.length ||
    selection.owlIds?.length ||
    selection.boarIds?.length ||
    selection.presetIds?.length ||
    selection.wolfIds?.length ||
    selection.hawkIds?.length ||
    selection.eagleIds?.length ||
    selection.elephantIds?.length,
  );
};

export const isTimeCriticalFilterActive = (filters: Filters): filters is FiltersWithTimeCritical =>
  filters.isTimeCritical !== undefined &&
  Boolean(
    filters.roleAndStep?.length ||
    filters.groveRankOptions?.length ||
    filters.isGrazingOptions?.length ||
    filters.isAlternative !== undefined ||
    filters.tetherStatus?.length ||
    filters.chosenWolvesStatus?.length ||
    filters.otterId?.length ||
    filters.reserveRank?.length ||
    filters.hornet?.length ||
    filters.isPrevented?.length ||
    filters.latestEventAt !== undefined ||
    filters.fang?.length ||
    filters.tangle?.length ||
    filters.tangleReason?.length ||
    filters.policy !== undefined ||
    filters.remark !== undefined ||
    filters.clan !== undefined,
  );

export const countQueryOf = (query: BoardQuery | BoardCountQuery): BoardCountQuery => {
  return { herdEnvironment: query.herdEnvironment, selection: query.selection, filters: query.filters };
};
