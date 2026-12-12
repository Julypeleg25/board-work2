import { Args, Query, Resolver } from '@nestjs/graphql';
import {
  idSchema,
  eagleBankInputSchema,
  hasSelectionFields,
  type EagleBankInput,
  type EagleBankQuery,
  type EaglePlanningNames,
} from '@herd/contract';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { EagleSearchRepository } from '../../eagles/lookup/eagle-search.repository';
import { EaglePlanningNamesRepository } from '../../eagles/lookup/eagle-planning-names.repository';
import { eagleCodeSearchInputSchema } from './graphql-input.schemas';
import { parseGraphQLInput } from './graphql-input.utils';

@Resolver()
export class EagleLookupResolver {
  constructor(
    private readonly searchRepository: EagleSearchRepository,
    private readonly planningNamesRepository: EaglePlanningNamesRepository,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  @Query('bankEagleIds')
  async fetchBankEagleIds(@Args('input') queryInput: EagleBankInput): Promise<string[]> {
    const selection: EagleBankQuery = parseGraphQLInput(eagleBankInputSchema, queryInput);

    if (!hasSelectionFields(selection)) return [];

    return this.databaseQueryFetcher.fetchQueryResult('bankEagleIds', (transaction) =>
      this.searchRepository.findEagleIdsBySelection(selection, transaction),
    );
  }

  @Query('searchEagleIds')
  async searchEagleIds(@Args('ids') ids: string[], @Args('text') text: string): Promise<string[]> {
    const { ids: eagleIds, text: searchText } = parseGraphQLInput(eagleCodeSearchInputSchema, { ids, text });

    if (!eagleIds.length) return [];

    return this.databaseQueryFetcher.fetchQueryResult('searchEagleIds', (transaction) =>
      this.searchRepository.findEagleIdsByMooseCode(eagleIds, searchText, transaction),
    );
  }

  @Query('eaglePlanningNames')
  fetchEaglePlanningNames(@Args('eagleId') eagleId: string): Promise<EaglePlanningNames> {
    const parsedEagleId = parseGraphQLInput(idSchema, eagleId);

    return this.databaseQueryFetcher.fetchQueryResult('eaglePlanningNames', (transaction) =>
      this.planningNamesRepository.fetchEaglePlanningNames(parsedEagleId, transaction),
    );
  }
}
