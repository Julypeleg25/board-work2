import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Selection } from '@herd/contract';
import { fetchPresetSelection } from '../../board/query/preset-selection';
import { buildEagleIdsBySelectionStatement } from './eagle-search.queries';
import type { EagleIdRow } from './eagle-search.repository.types';
import type { QueryRows } from '../../database/sql.types';

@Injectable()
export class EagleSearchRepository {
  async fetchEagleIdsBySelection(selection: Selection, transaction: Knex.Transaction): Promise<string[]> {
    const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);
    const statement = buildEagleIdsBySelectionStatement(selection, expandedPresetSelection);
    const { rows } = await transaction.raw<QueryRows<EagleIdRow>>(statement.sql, statement.bindings);

    return rows.map(({ id }) => id);
  }
}
