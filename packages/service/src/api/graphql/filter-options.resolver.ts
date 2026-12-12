import { Args, Resolver, Subscription } from '@nestjs/graphql';
import type { FilterOptions } from '@herd/contract';
import { SharedQueryRegistry } from '../../board/shared-queries/shared-query-registry';
import { filterOptionsQueryInputSchema } from './graphql-input.schemas';
import type { FilterOptionsQueryInput } from './graphql-input.types';
import { parseGraphQLInput } from './graphql-input.utils';
import { subscribeToQueryUpdates } from './query-subscription.utils';

@Resolver()
export class FilterOptionsResolver {
  constructor(private readonly sharedQueryRegistry: SharedQueryRegistry) {}

  @Subscription('boardFilterOptions', {
    resolve: (filterOptions: FilterOptions) => filterOptions,
  })
  subscribeToBoardFilterOptions(
    @Args('query') queryInput: FilterOptionsQueryInput,
  ): AsyncIterableIterator<FilterOptions> {
    const query = parseGraphQLInput(filterOptionsQueryInputSchema, queryInput);

    return subscribeToQueryUpdates<FilterOptions>('filter_options', (listener) =>
      this.sharedQueryRegistry.subscribeToFilterOptions(query, listener),
    );
  }
}
