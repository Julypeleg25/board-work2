import type { BoardCountQuery, BoardQuery, Filters, Selection } from '../models/board-query';

/** A campaignId alone does not select any entities. Empty lists are inactive. */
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

/**
 * Time-critical filtering applies only alongside one of these activating filters. Empty lists are inactive.
 */
export const isTimeCriticalFilterActive = (
  filters: Filters,
): filters is Filters & { readonly isTimeCritical: boolean } =>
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
    filters.isBlocked?.length ||
    filters.latestEventAt?.length ||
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
