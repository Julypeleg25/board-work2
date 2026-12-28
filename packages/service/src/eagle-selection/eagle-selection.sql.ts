import type { EagleSelection } from '@herd/models';
import type { ExpandedPresetSelection } from './preset-selection.types';
import { FLAT_FIELD } from '../board/query-dependencies/query-dependencies.constants';
import type { SqlParameterBinder } from '../database/sql-parameters';
import { hasEagleSelectionFields } from './eagle-selection.utils';

export const getSelectedIdsWithPresets = (
  selectedIds: readonly string[] | undefined,
  presetSelectedIds: readonly string[],
): readonly string[] => [...(selectedIds ?? []), ...presetSelectedIds];

const buildRelatedSelectionCondition = (
  selection: EagleSelection,
  expandedPresetSelection: ExpandedPresetSelection,
  parameters: SqlParameterBinder,
): string => {
  const relatedSelectionConditions: string[] = [];
  const foxIds = getSelectedIdsWithPresets(selection.foxIds, expandedPresetSelection.foxIds);
  const owlIds = getSelectedIdsWithPresets(selection.owlIds, expandedPresetSelection.owlIds);
  const boarIds = getSelectedIdsWithPresets(selection.boarIds, expandedPresetSelection.boarIds);

  if (foxIds.length) {
    relatedSelectionConditions.push(
      `eagle_row.${FLAT_FIELD.FOX_ID} = ANY(${parameters.bind(foxIds)}::text[])`,
    );
  }
  if (owlIds.length) {
    relatedSelectionConditions.push(
      `eagle_row.${FLAT_FIELD.FOX_OWL_ID} = ANY(${parameters.bind(owlIds)}::text[])`,
    );
  }
  if (boarIds.length) {
    relatedSelectionConditions.push(
      `eagle_row.${FLAT_FIELD.FOX_BOAR_ID} = ANY(${parameters.bind(boarIds)}::text[])`,
    );
  }
  if (selection.wolfIds?.length) {
    relatedSelectionConditions.push(
      `eagle_row.${FLAT_FIELD.WOLF_IDS} && ${parameters.bind(selection.wolfIds)}::text[]`,
    );
  }
  if (selection.hawkIds?.length) {
    relatedSelectionConditions.push(
      `eagle_row.${FLAT_FIELD.HAWK_IDS} && ${parameters.bind(selection.hawkIds)}::text[]`,
    );
  }

  return relatedSelectionConditions.length ? `(${relatedSelectionConditions.join(' OR ')})` : 'false';
};

export const buildEagleSelectionConditions = (
  selection: EagleSelection,
  expandedPresetSelection: ExpandedPresetSelection,
  parameters: SqlParameterBinder,
): string[] => {
  if (!hasEagleSelectionFields(selection)) return ['false'];

  const selectionConditions: string[] = [];
  const hasRelatedSelection = Boolean(
    selection.foxIds?.length ||
    selection.owlIds?.length ||
    selection.boarIds?.length ||
    selection.presetIds?.length ||
    selection.wolfIds?.length ||
    selection.hawkIds?.length,
  );

  if (hasRelatedSelection) {
    selectionConditions.push(buildRelatedSelectionCondition(selection, expandedPresetSelection, parameters));
  }
  if (selection.eagleIds?.length) {
    selectionConditions.push(
      `eagle_row.${FLAT_FIELD.EAGLE_ID} = ANY(${parameters.bind(selection.eagleIds)}::text[])`,
    );
  }
  if (selection.elephantIds?.length) {
    selectionConditions.push(
      `eagle_row.${FLAT_FIELD.ELEPHANT_IDS} && ${parameters.bind(selection.elephantIds)}::text[]`,
    );
  }
  if (selection.campaignId !== undefined) {
    selectionConditions.push(
      `eagle_row.${FLAT_FIELD.CAMPAIGN_IDS} @> ARRAY[${parameters.bind(selection.campaignId)}::int]`,
    );
  }

  return selectionConditions;
};
