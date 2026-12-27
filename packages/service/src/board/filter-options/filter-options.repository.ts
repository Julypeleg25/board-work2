import type { FilterOptions, Selection } from '@herd/contract';
import type { Knex } from 'knex';
import { Injectable } from '@nestjs/common';
import { buildFilterOptionsStatement } from './filter-options.sql';
import type { ExpandedPresetSelection } from '../query/board-query.types';
import type { SingleQueryRow } from '../../database/sql.types';

@Injectable()
export class FilterOptionsRepository {
  async fetchFilterOptions(
    selection: Selection,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<FilterOptions> {
    const statement = buildFilterOptionsStatement(selection, expandedPresetSelection);
    const {
      rows: [filterOptions],
    } = await transaction.raw<SingleQueryRow<FilterOptions>>(statement.sql, statement.bindings);

    return filterOptions;
  }
}
