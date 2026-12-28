import type { EagleSelection } from '@herd/models';
import type { ExpandedPresetSelection } from './preset-selection.types';
import { EAGLE_BOARD_ROW_COLUMN } from '../eagle-board-row/eagle-board-row.constants';
import type { SqlParameterBinder } from '../database/sql-parameters';
import { hasSelectedIds } from './eagle-selection.utils';

export const getSelectedIdsWithPresets = (
  selectedIds: readonly string[] | undefined,
  presetSelectedIds: readonly string[],
): readonly string[] => [...(selectedIds ?? []), ...presetSelectedIds];

export const buildEagleSelectionConditions = (
  selection: EagleSelection,
  expandedPresetSelection: ExpandedPresetSelection,
  parameters: SqlParameterBinder,
): string[] => {
  if (!hasSelectedIds(selection)) return ['false'];

  const foxIds = getSelectedIdsWithPresets(selection.foxIds, expandedPresetSelection.foxIds);
  const owlIds = getSelectedIdsWithPresets(selection.owlIds, expandedPresetSelection.owlIds);
  const boarIds = getSelectedIdsWithPresets(selection.boarIds, expandedPresetSelection.boarIds);

  // TODO: find a better name for orConditions.
  const orConditions: string[] = [];
  if (foxIds.length) {
    orConditions.push(`eagle_row.${EAGLE_BOARD_ROW_COLUMN.FOX_ID} = ANY(${parameters.bind(foxIds)}::text[])`);
  }
  if (owlIds.length) {
    orConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.FOX_OWL_ID} = ANY(${parameters.bind(owlIds)}::text[])`,
    );
  }
  if (boarIds.length) {
    orConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.FOX_BOAR_ID} = ANY(${parameters.bind(boarIds)}::text[])`,
    );
  }
  if (selection.wolfIds?.length) {
    orConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.WOLF_IDS} && ${parameters.bind(selection.wolfIds)}::text[]`,
    );
  }
  if (selection.hawkIds?.length) {
    orConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.HAWK_IDS} && ${parameters.bind(selection.hawkIds)}::text[]`,
    );
  }

  const selectionConditions: string[] = [];
  if (orConditions.length) {
    selectionConditions.push(`(${orConditions.join(' OR ')})`);
  } else if (selection.presetIds?.length) {
    // The selected presets hold nothing, so no eagle matches.
    selectionConditions.push('false');
  }
  if (selection.eagleIds?.length) {
    selectionConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.EAGLE_ID} = ANY(${parameters.bind(selection.eagleIds)}::text[])`,
    );
  }
  if (selection.elephantIds?.length) {
    selectionConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.ELEPHANT_IDS} && ${parameters.bind(selection.elephantIds)}::text[]`,
    );
  }
  if (selection.campaignId !== undefined) {
    selectionConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.CAMPAIGN_IDS} @> ARRAY[${parameters.bind(selection.campaignId)}::int]`,
    );
  }

  return selectionConditions;
};
