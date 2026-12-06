import type { FilterOptions, FilterOptionsQuery } from '@herd/contract';
import type { Knex } from 'knex';
import { Injectable } from '@nestjs/common';
import { buildFilterOptionsStatement } from './filter-options.sql';
import type { ExpandedPresetSelection } from '../query/board-query.types';

@Injectable()
export class FilterOptionsRepository {
  async fetchFilterOptions(
    query: FilterOptionsQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<FilterOptions> {
    const statement = buildFilterOptionsStatement(query.selection, expandedPresetSelection);
    const result = await transaction.raw<{ rows: [FilterOptions] }>(statement.sql, statement.bindings);
    return result.rows[0];
  }
}
