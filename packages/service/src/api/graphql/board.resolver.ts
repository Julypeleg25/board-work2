import { Args, Resolver, Subscription } from '@nestjs/graphql';
import type { BoardCountEvent, BoardSnapshotEvent } from '@herd/contract';
import { SharedQueryRegistry } from '../../board/shared-queries/shared-query-registry';
import { boardCountQueryInputSchema, boardQueryInputSchema } from './graphql-input.schemas';
import type { BoardCountQueryInput, BoardQueryInput } from './graphql-input.types';
import { parseGraphQLInput } from './graphql-input.utils';
import { subscribeToQueryUpdates } from './query-subscription.utils';

@Resolver()
export class BoardResolver {
  constructor(private readonly sharedQueries: SharedQueryRegistry) {}

  @Subscription('board', {
    resolve: (event: BoardSnapshotEvent) => event,
  })
  subscribeToBoardResults(
    @Args('boardId') boardId: string,
    @Args('query') input: BoardQueryInput,
  ): AsyncIterableIterator<BoardSnapshotEvent> {
    const query = parseGraphQLInput(boardQueryInputSchema, input);

    return subscribeToQueryUpdates<BoardSnapshotEvent>((listener) =>
      this.sharedQueries.subscribeToBoardResults(query, (result) => listener({ kind: 'snapshot', boardId, result })),
    );
  }

  @Subscription('boardCount', {
    resolve: (event: BoardCountEvent) => event,
  })
  subscribeToBoardCount(
    @Args('boardId') boardId: string,
    @Args('query') input: BoardCountQueryInput,
  ): AsyncIterableIterator<BoardCountEvent> {
    const query = parseGraphQLInput(boardCountQueryInputSchema, input);

    return subscribeToQueryUpdates<BoardCountEvent>((listener) =>
      this.sharedQueries.subscribeToBoardCount(query, (total) => listener({ kind: 'count', boardId, total })),
    );
  }
}
