import { Args, Query, Resolver } from '@nestjs/graphql';
import type { EaglePlanningNames } from '@herd/models';
import { hasSelectedIds } from '../../../eagle-selection/eagle-selection.utils';
import { DatabaseQueryFetcher } from '../../../database/database-query-fetcher';
import { fetchEagleIdsBySelection } from '../../../eagles/lookup/bank-eagle-ids.queries';
import { fetchEaglePlanningNames } from '../../../eagles/lookup/eagle-planning-names.queries';
import { eagleBankInputSchema } from '../graphql-input.schemas';
import type { EagleBankInput, EagleBankQuery } from '../graphql-input.types';
import { parseGraphQLInput } from '../graphql-input.utils';

@Resolver()
export class EagleLookupResolver {
  constructor(private readonly databaseQueryFetcher: DatabaseQueryFetcher) {}

  @Query('bankEagleIds')
  async fetchBankEagleIds(@Args('input') queryInput: EagleBankInput): Promise<string[]> {
    const selection: EagleBankQuery = parseGraphQLInput(eagleBankInputSchema, queryInput);

    if (!hasSelectedIds(selection)) return [];

    return this.databaseQueryFetcher.fetchQueryResult('bank_eagle_ids', (transaction) =>
      fetchEagleIdsBySelection(selection, transaction),
    );
  }

  @Query('eaglePlanningNames')
  fetchEaglePlanningNames(@Args('eagleId') eagleId: string): Promise<EaglePlanningNames> {
    return this.databaseQueryFetcher.fetchQueryResult('eagle_planning_names', (transaction) =>
      fetchEaglePlanningNames(eagleId, transaction),
    );
  }
}
