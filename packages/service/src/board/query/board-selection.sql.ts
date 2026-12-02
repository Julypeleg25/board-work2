import { hasSelectionFields } from '@herd/contract';
import type { Selection } from '@herd/contract';
import { EMPTY_IDS } from './board-query.constants';
import type { ExpandedPresetSelection } from './board-query.types';
import type { SqlParameterBinder } from '../../database/sql-parameters';

/**
 * The IDs of one family selected directly or through presets, copied only when both have IDs; an ID in both does not
 * change ANY().
 */
const getSelectedIdsWithPresets = (
  selectedIds: readonly string[] | undefined,
  presetSelectedIds: readonly string[],
): readonly string[] => {
  if (!selectedIds?.length) return presetSelectedIds;
  if (!presetSelectedIds.length) return selectedIds;

  return [...selectedIds, ...presetSelectedIds];
};

export const buildSelectionConditions = (
  selection: Selection,
  expandedPresetSelection: ExpandedPresetSelection,
  sql: SqlParameterBinder,
): string[] => {
  if (!hasSelectionFields(selection)) {
    return ['false'];
  }

  const selectionConditions: string[] = [];

  if (
    selection.foxIds?.length ||
    selection.owlIds?.length ||
    selection.boarIds?.length ||
    selection.presetIds?.length ||
    selection.wolfIds?.length ||
    selection.hawkIds?.length
  ) {
    const relatedSelectionConditions: string[] = [];
    const foxIds = getSelectedIdsWithPresets(selection.foxIds, expandedPresetSelection.foxIds);
    const owlIds = getSelectedIdsWithPresets(selection.owlIds, expandedPresetSelection.owlIds);
    const boarIds = getSelectedIdsWithPresets(selection.boarIds, expandedPresetSelection.boarIds);
    const wolfIds = selection.wolfIds ?? EMPTY_IDS;
    const hawkIds = selection.hawkIds ?? EMPTY_IDS;
    if (foxIds.length) {
      relatedSelectionConditions.push(`eagle_row.fox_id = ANY(${sql.bind(foxIds)}::text[])`);
    }
    if (owlIds.length) {
      relatedSelectionConditions.push(`eagle_row.fox_owl_id = ANY(${sql.bind(owlIds)}::text[])`);
    }
    if (boarIds.length) {
      relatedSelectionConditions.push(`eagle_row.fox_boar_id = ANY(${sql.bind(boarIds)}::text[])`);
    }
    if (wolfIds.length) {
      relatedSelectionConditions.push(`eagle_row.wolf_ids && ${sql.bind(wolfIds)}::text[]`);
    }
    if (hawkIds.length) {
      relatedSelectionConditions.push(`eagle_row.hawk_ids && ${sql.bind(hawkIds)}::text[]`);
    }
    selectionConditions.push(
      relatedSelectionConditions.length ? `(${relatedSelectionConditions.join(' OR ')})` : 'false',
    );
  }
  if (selection.eagleIds?.length) {
    selectionConditions.push(`eagle_row.eagle_id = ANY(${sql.bind(selection.eagleIds)}::text[])`);
  }
  if (selection.elephantIds?.length) {
    selectionConditions.push(`eagle_row.elephant_ids && ${sql.bind(selection.elephantIds)}::text[]`);
  }
  if (selection.campaignId !== undefined && selection.campaignId !== null) {
    selectionConditions.push(`eagle_row.campaign_ids @> ARRAY[${sql.bind(selection.campaignId)}::int]`);
  }

  return selectionConditions;
};
