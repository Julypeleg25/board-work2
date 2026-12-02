import { Args, Resolver, Subscription } from '@nestjs/graphql';
import type { FilterOptions } from '@herd/contract';
import { SharedQueryRegistry } from '../../board/shared-queries/shared-query-registry';
import { filterOptionsQueryInputSchema } from './graphql-input.schemas';
import type { FilterOptionsQueryInput } from './graphql-input.types';
import { parseGraphQLInput } from './graphql-input.utils';
import { subscribeToQueryUpdates } from './query-subscription.utils';

@Resolver()
export class FilterOptionsResolver {
  constructor(private readonly sharedQueries: SharedQueryRegistry) {}

  @Subscription('boardFilterOptions', {
    resolve: (options: FilterOptions) => options,
  })
  boardFilterOptions(@Args('query') input: FilterOptionsQueryInput): AsyncIterableIterator<FilterOptions> {
    const query = parseGraphQLInput(filterOptionsQueryInputSchema, input);

    return subscribeToQueryUpdates<FilterOptions>((listener) =>
      this.sharedQueries.subscribeToFilterOptions(query, listener),
    );
  }
}
