import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Selection } from '@herd/contract';
import { fetchPresetSelection } from '../../board/query/preset-selection';
import { asKnexBinding } from '../../database/sql-parameters';
import { buildEagleIdsBySelectionStatement, FIND_EAGLE_IDS_BY_MOOSE_CODE_SQL } from './eagle-search.queries';

interface EagleIdRow {
  readonly id: string;
}

/**
 * Finds eagle IDs in the synchronized flat board rows of the caller's snapshot. A source change whose flat-row refresh
 * is still queued is not visible yet; a returned result is never updated afterwards.
 */
@Injectable()
export class EagleSearchRepository {
  async findEagleIdsBySelection(selection: Selection, transaction: Knex.Transaction): Promise<string[]> {
    const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);
    const statement = buildEagleIdsBySelectionStatement(selection, expandedPresetSelection);
    const { rows } = await transaction.raw<{ rows: EagleIdRow[] }>(statement.sql, statement.bindings);

    return rows.map(({ id }) => id);
  }

  async findEagleIdsByMooseCode(
    eagleIds: readonly string[],
    searchText: string,
    transaction: Knex.Transaction,
  ): Promise<string[]> {
    const { rows } = await transaction.raw<{ rows: EagleIdRow[] }>(FIND_EAGLE_IDS_BY_MOOSE_CODE_SQL, [
      asKnexBinding(eagleIds),
      searchText,
    ]);

    return rows.map(({ id }) => id);
  }
}
