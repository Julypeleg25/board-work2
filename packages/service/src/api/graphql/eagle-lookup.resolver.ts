import { Args, Context, Query, Resolver } from '@nestjs/graphql';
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
  async fetchBankEagleIds(
    @Args('input') queryInput: EagleBankInput,
    @Context('queryCancellationSignal') queryCancellationSignal: AbortSignal,
  ): Promise<string[]> {
    const selection: EagleBankQuery = parseGraphQLInput(eagleBankInputSchema, queryInput);

    if (!hasSelectionFields(selection)) return [];

    return this.databaseQueryFetcher.fetchQueryResult(
      (transaction) => this.searchRepository.findEagleIdsBySelection(selection, transaction),
      { cancellationSignal: queryCancellationSignal },
    );
  }

  @Query('searchEagleIds')
  async searchEagleIds(
    @Args('ids') ids: string[],
    @Args('text') text: string,
    @Context('queryCancellationSignal') queryCancellationSignal: AbortSignal,
  ): Promise<string[]> {
    const { ids: eagleIds, text: searchText } = parseGraphQLInput(eagleCodeSearchInputSchema, { ids, text });

    if (!eagleIds.length) return [];

    return this.databaseQueryFetcher.fetchQueryResult(
      (transaction) => this.searchRepository.findEagleIdsByMooseCode(eagleIds, searchText, transaction),
      { cancellationSignal: queryCancellationSignal },
    );
  }

  @Query('eaglePlanningNames')
  fetchEaglePlanningNames(
    @Args('eagleId') eagleId: string,
    @Context('queryCancellationSignal') queryCancellationSignal: AbortSignal,
  ): Promise<EaglePlanningNames> {
    const parsedEagleId = parseGraphQLInput(idSchema, eagleId);

    return this.databaseQueryFetcher.fetchQueryResult(
      (transaction) => this.planningNamesRepository.fetchEaglePlanningNames(parsedEagleId, transaction),
      { cancellationSignal: queryCancellationSignal },
    );
  }
}
