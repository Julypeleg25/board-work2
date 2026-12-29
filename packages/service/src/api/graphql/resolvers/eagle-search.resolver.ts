import { Args, Resolver, Subscription } from '@nestjs/graphql';
import { SharedQueryRegistry } from '../../../board/shared-queries/shared-query-registry';
import { BOARD_QUERY_KIND } from '../../../board/query/board-query.constants';
import { eagleCodeSearchInputSchema } from '../graphql-input.schemas';
import type { EagleCodeSearchInput } from '../graphql-input.types';
import { parseGraphQLInput } from '../graphql-input.utils';
import { subscribeToQueryUpdates } from '../subscriptions/query-subscription.utils';

@Resolver()
export class EagleSearchResolver {
  constructor(private readonly sharedQueryRegistry: SharedQueryRegistry) {}

  @Subscription('searchEagleIds', {
    resolve: (eagleIds: string[]) => eagleIds,
  })
  subscribeToEagleSearch(@Args('input') searchInput: EagleCodeSearchInput): AsyncIterableIterator<string[]> {
    const query = parseGraphQLInput(eagleCodeSearchInputSchema, searchInput);

    return subscribeToQueryUpdates<string[]>(BOARD_QUERY_KIND.EAGLE_SEARCH, (listener) =>
      this.sharedQueryRegistry.subscribeToEagleSearch(query, listener),
    );
  }
}
