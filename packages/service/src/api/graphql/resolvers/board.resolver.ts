import { Args, Resolver, Subscription } from '@nestjs/graphql';
import type { BoardCountEvent, BoardResultEvent } from '@herd/models';
import { SharedQueryRegistry } from '../../../board/shared-queries/shared-query-registry';
import { BOARD_QUERY_KIND } from '../../../board/query/board-query.constants';
import { boardCountQueryInputSchema, boardQueryInputSchema } from '../graphql-input.schemas';
import type { BoardCountQueryInput, BoardQueryInput } from '../graphql-input.types';
import { parseGraphQLInput } from '../graphql-input.utils';
import { subscribeToQueryUpdates } from '../subscriptions/query-subscription.utils';

@Resolver()
export class BoardResolver {
  constructor(private readonly sharedQueryRegistry: SharedQueryRegistry) {}

  @Subscription('board', {
    resolve: (queryResult: BoardResultEvent) => queryResult,
  })
  subscribeToBoardResults(
    @Args('boardId') boardId: string,
    @Args('query') queryInput: BoardQueryInput,
  ): AsyncIterableIterator<BoardResultEvent> {
    const query = parseGraphQLInput(boardQueryInputSchema, queryInput);

    return subscribeToQueryUpdates<BoardResultEvent>(BOARD_QUERY_KIND.BOARD, (listener) =>
      this.sharedQueryRegistry.subscribeToBoardResults(query, (queryResult) =>
        listener({ kind: 'snapshot', boardId, result: queryResult }),
      ),
    );
  }

  @Subscription('boardCount', {
    resolve: (event: BoardCountEvent) => event,
  })
  subscribeToBoardCount(
    @Args('boardId') boardId: string,
    @Args('query') queryInput: BoardCountQueryInput,
  ): AsyncIterableIterator<BoardCountEvent> {
    const query = parseGraphQLInput(boardCountQueryInputSchema, queryInput);

    return subscribeToQueryUpdates<BoardCountEvent>(BOARD_QUERY_KIND.COUNT, (listener) =>
      this.sharedQueryRegistry.subscribeToBoardCount(query, (queryResult) =>
        listener({ kind: 'count', boardId, total: queryResult }),
      ),
    );
  }
}
