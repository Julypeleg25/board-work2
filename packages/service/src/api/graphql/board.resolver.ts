import { Args, Resolver, Subscription } from '@nestjs/graphql';
import type { BoardCountEvent, BoardResultEvent } from '@herd/contract';
import { SharedQueryRegistry } from '../../board/shared-queries/shared-query-registry';
import { boardCountQueryInputSchema, boardQueryInputSchema } from './graphql-input.schemas';
import type { BoardCountQueryInput, BoardQueryInput } from './graphql-input.types';
import { parseGraphQLInput } from './graphql-input.utils';
import { subscribeToQueryUpdates } from './query-subscription.utils';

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

    return subscribeToQueryUpdates<BoardResultEvent>('board', (listener) =>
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

    return subscribeToQueryUpdates<BoardCountEvent>('count', (listener) =>
      this.sharedQueryRegistry.subscribeToBoardCount(query, (queryResult) =>
        listener({ kind: 'count', boardId, total: queryResult }),
      ),
    );
  }
}
