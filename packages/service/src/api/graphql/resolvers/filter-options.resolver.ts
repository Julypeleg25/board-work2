import { Args, Resolver, Subscription } from '@nestjs/graphql';
import { eagleSelectionQuerySchema, type BoardFilterOptions } from '@herd/models';
import { SharedQueryRegistry } from '../../../board/shared-queries/shared-query-registry';
import { BOARD_QUERY_KIND } from '../../../board/query/board-query.constants';
import type { FilterOptionsQueryInput } from '../graphql-input.types';
import { parseGraphQLInput } from '../graphql-input.utils';
import { subscribeToQueryUpdates } from '../subscriptions/query-subscription.utils';

@Resolver()
export class FilterOptionsResolver {
  constructor(private readonly sharedQueryRegistry: SharedQueryRegistry) {}

  @Subscription('boardFilterOptions', {
    resolve: (filterOptions: BoardFilterOptions) => filterOptions,
  })
  subscribeToBoardFilterOptions(
    @Args('query') queryInput: FilterOptionsQueryInput,
  ): AsyncIterableIterator<BoardFilterOptions> {
    const query = parseGraphQLInput(eagleSelectionQuerySchema, queryInput);

    return subscribeToQueryUpdates<BoardFilterOptions>(BOARD_QUERY_KIND.FILTER_OPTIONS, (listener) =>
      this.sharedQueryRegistry.subscribeToFilterOptions(query, listener),
    );
  }
}
