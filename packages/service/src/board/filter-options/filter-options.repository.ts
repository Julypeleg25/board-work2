import type { FilterOptions, FilterOptionsQuery } from '@herd/contract';
import type { Knex } from 'knex';
import { Injectable } from '@nestjs/common';
import { buildFilterOptionsStatement } from './filter-options.sql';
import type { ExpandedPresetSelection } from '../query/board-query.types';

/**
 * Selection-scoped options over the current flat/source adapter (`boardFilterOptions`):
 * - otters, fangs, tangles and tangle reasons of the selected eagles **joined to an existing otter** (the source
 *   inner-joins `otter`, so eagles without one contribute nothing), before any scalar or site filter;
 * - the selected wolves plus the wolves carrying a selected hawk, the selected hawks, and the selected boars plus
 *   the boars of the selected presets. Preset relationships and category behavior are covered by integration tests.
 */
@Injectable()
export class FilterOptionsRepository {
  /** The caller supplies a non-empty selection, its transaction, and presets expanded inside that same snapshot. */
  async fetchFilterOptions(
    query: FilterOptionsQuery,
    transaction: Knex.Transaction,
    expandedPresetSelection: ExpandedPresetSelection,
  ): Promise<FilterOptions> {
    const statement = buildFilterOptionsStatement(query.selection, expandedPresetSelection);
    // An aggregate SELECT without GROUP BY: always exactly one row of seven JSON option arrays.
    const result = await transaction.raw<{ rows: [FilterOptions] }>(statement.sql, statement.bindings);
    return result.rows[0];
  }
}
