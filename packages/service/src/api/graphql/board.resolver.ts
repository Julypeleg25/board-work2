import { Args, Resolver, Subscription } from '@nestjs/graphql';
import type { BoardCountEvent, BoardRowsEvent, BoardSnapshotEvent, BoardUpdateEvent } from '@herd/contract';
import { SharedQueryRegistry } from '../../board/shared-queries/shared-query-registry';
import { boardCountQueryInputSchema, boardQueryInputSchema } from './graphql-input.schemas';
import type { BoardCountQueryInput, BoardQueryInput } from './graphql-input.types';
import { parseGraphQLInput } from './graphql-input.utils';
import { BoardRowsStream } from './board-rows-stream';
import { BoardUpdatesStream } from './board-updates-stream';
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
      this.sharedQueries.subscribeToBoardResults(query, (result) =>
        listener({ kind: 'snapshot', boardId, result }),
      ),
    );
  }

  @Subscription('boardUpdates', {
    resolve: (event: BoardUpdateEvent) => event,
  })
  subscribeToBoardUpdates(
    @Args('boardId') boardId: string,
    @Args('query') input: BoardQueryInput,
  ): AsyncIterableIterator<BoardUpdateEvent> {
    const query = parseGraphQLInput(boardQueryInputSchema, input);
    let unsubscribe: (() => void) | undefined;
    const stream = new BoardUpdatesStream(boardId, () => unsubscribe?.());

    unsubscribe = this.sharedQueries.subscribeToBoardResults(query, (result) => stream.onBoardResult(result));

    return stream;
  }

  @Subscription('boardRows', {
    resolve: (event: BoardRowsEvent) => event,
  })
  subscribeToBoardRows(
    @Args('boardId') boardId: string,
    @Args('query') input: BoardQueryInput,
  ): AsyncIterableIterator<BoardRowsEvent> {
    const query = parseGraphQLInput(boardQueryInputSchema, input);
    let unsubscribe: (() => void) | undefined;
    const stream = new BoardRowsStream(boardId, query.sort, () => unsubscribe?.());
    const subscription = this.sharedQueries.subscribeToBoardRows(query, (changes) => stream.onChanges(changes));

    unsubscribe = subscription.unsubscribe;
    stream.start(subscription.rowSync);

    return stream;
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
