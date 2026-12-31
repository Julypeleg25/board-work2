import type { BoardFilters } from '@herd/models';
import { toSortedUniqueList } from '../common/sorted-list.utils';

export const isTimeCriticalFilterActive = (filters: BoardFilters): boolean =>
  filters.isTimeCritical !== undefined &&
  Boolean(
    filters.roleAndStep?.length ||
    filters.groveRankOptions?.length ||
    filters.isGrazingOptions !== undefined ||
    filters.isAlternativeOptions !== undefined ||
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
    filters.remark?.length ||
    filters.clan?.length,
  );

export const normalizeBoardFilters = (filters: BoardFilters): BoardFilters =>
  ({
    roleAndStep: toSortedUniqueList(filters.roleAndStep),
    groveRankOptions: toSortedUniqueList(filters.groveRankOptions),
    isGrazingOptions: filters.isGrazingOptions,
    tetherStatus: toSortedUniqueList(filters.tetherStatus),
    chosenWolvesStatus: toSortedUniqueList(filters.chosenWolvesStatus),
    otterId: toSortedUniqueList(filters.otterId),
    reserveRank: toSortedUniqueList(filters.reserveRank),
    fang: toSortedUniqueList(filters.fang),
    tangle: toSortedUniqueList(filters.tangle),
    tangleReason: toSortedUniqueList(filters.tangleReason),
    isAlternativeOptions: filters.isAlternativeOptions,
    isTimeCritical: isTimeCriticalFilterActive(filters) ? filters.isTimeCritical : undefined,
    latestEventAt: filters.latestEventAt,
    remark: toSortedUniqueList(filters.remark),
    clan: toSortedUniqueList(filters.clan),
    policy: filters.policy,
    hornet: toSortedUniqueList(filters.hornet),
    approvalA: toSortedUniqueList(filters.approvalA),
    approvalB: toSortedUniqueList(filters.approvalB),
    approvalC: toSortedUniqueList(filters.approvalC),
    method: toSortedUniqueList(filters.method),
    coordinationStatus: toSortedUniqueList(filters.coordinationStatus),
    huntStatus: toSortedUniqueList(filters.huntStatus),
    polygons: filters.polygons?.length ? filters.polygons : undefined,
    onlyExistingSites: filters.onlyExistingSites || undefined,
    mooseCodes: toSortedUniqueList(filters.mooseCodes),
    hasPartner: filters.hasPartner,
    isPrevented: toSortedUniqueList(filters.isPrevented),
    wolfFilter: toSortedUniqueList(filters.wolfFilter),
    hawkFilter: toSortedUniqueList(filters.hawkFilter),
    boarFilter: toSortedUniqueList(filters.boarFilter),
  }) satisfies Record<keyof BoardFilters, unknown>;
