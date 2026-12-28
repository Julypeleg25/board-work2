import type { EagleSelection, EagleSelectionQuery } from '@herd/models';
import { toSortedUniqueList } from '../common/sorted-list.utils';

export const normalizeEagleSelection = (selection: EagleSelection): EagleSelection =>
  ({
    foxIds: toSortedUniqueList(selection.foxIds),
    owlIds: toSortedUniqueList(selection.owlIds),
    boarIds: toSortedUniqueList(selection.boarIds),
    presetIds: toSortedUniqueList(selection.presetIds),
    wolfIds: toSortedUniqueList(selection.wolfIds),
    hawkIds: toSortedUniqueList(selection.hawkIds),
    eagleIds: toSortedUniqueList(selection.eagleIds),
    elephantIds: toSortedUniqueList(selection.elephantIds),
    campaignId: selection.campaignId,
  }) satisfies Record<keyof EagleSelection, unknown>;

export const normalizeEagleSelectionQuery = (query: EagleSelectionQuery): EagleSelectionQuery => ({
  herdEnvironment: query.herdEnvironment,
  selection: normalizeEagleSelection(query.selection),
});
