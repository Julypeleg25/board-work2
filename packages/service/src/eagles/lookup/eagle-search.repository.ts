import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { Selection } from '@herd/contract';
import { fetchPresetSelection } from '../../board/query/preset-selection';
import { buildEagleIdsBySelectionStatement } from './eagle-search.queries';

interface EagleIdRow {
  readonly id: string;
}

@Injectable()
export class EagleSearchRepository {
  async findEagleIdsBySelection(selection: Selection, transaction: Knex.Transaction): Promise<string[]> {
    const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);
    const statement = buildEagleIdsBySelectionStatement(selection, expandedPresetSelection);
    const { rows } = await transaction.raw<{ rows: EagleIdRow[] }>(statement.sql, statement.bindings);

    return rows.map(({ id }) => id);
  }
}
