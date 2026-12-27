import type { Knex } from 'knex';
import { asKnexBinding } from '../../database/sql-parameters';
import { EMPTY_EXPANDED_PRESET_SELECTION } from './board-query.constants';
import type { ExpandedPresetSelection } from './board-query.types';
import type { SingleQueryRow } from '../../database/sql.types';

const FETCH_PRESET_SELECTION_SQL = `WITH selected_presets AS MATERIALIZED (
  SELECT "foxIds", "owlIds", "boarIds" FROM herd.preset WHERE id = ANY(?::text[])
)
SELECT ARRAY(SELECT DISTINCT fox_id FROM selected_presets, unnest("foxIds") AS fox(fox_id)
              WHERE fox_id IS NOT NULL ORDER BY fox_id) AS "foxIds",
       ARRAY(SELECT DISTINCT owl_id FROM selected_presets, unnest("owlIds") AS owl(owl_id)
              WHERE owl_id IS NOT NULL ORDER BY owl_id) AS "owlIds",
       ARRAY(SELECT DISTINCT boar_id FROM selected_presets, unnest("boarIds") AS boar(boar_id)
              WHERE boar_id IS NOT NULL ORDER BY boar_id) AS "boarIds"`;

export const fetchPresetSelection = async (
  presetIds: readonly string[] | undefined,
  transaction: Knex.Transaction,
): Promise<ExpandedPresetSelection> => {
  if (!presetIds?.length) return EMPTY_EXPANDED_PRESET_SELECTION;

  const {
    rows: [presetSelection],
  } = await transaction.raw<SingleQueryRow<ExpandedPresetSelection>>(FETCH_PRESET_SELECTION_SQL, [
    asKnexBinding(presetIds),
  ]);

  return presetSelection;
};
