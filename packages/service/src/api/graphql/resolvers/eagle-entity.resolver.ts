import { Args, Context, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql';
import type {
  EntityVersionChange,
  EntityVersionSubscriptionResponse,
  EntityVersionSubscriptionRequest,
  EagleEntity,
} from '@herd/models';
import type WebSocket from 'ws';
import { DatabaseQueryFetcher } from '../../../database/database-query-fetcher';
import { fetchEaglesByIds } from '../../../eagles/entities/eagle-entity.queries';
import { EntityVersionSubscriptions } from '../../../eagles/entities/entity-version-subscriptions';
import { EntityVersionUpdatesStream } from '../subscriptions/entity-version-updates-stream';

@Resolver()
export class EagleEntityResolver {
  constructor(
    private readonly entityVersionSubscriptions: EntityVersionSubscriptions,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  @Query('eaglesByIds')
  async fetchEaglesByIds(@Args('ids') eagleIds: string[]): Promise<EagleEntity[]> {
    if (!eagleIds.length) return [];

    return this.databaseQueryFetcher.fetchQueryResult('eagles_by_ids', (transaction) =>
      fetchEaglesByIds(eagleIds, transaction),
    );
  }

  @Subscription('entityVersionChanges', {
    resolve: (entityVersionChanges: EntityVersionChange[]) => entityVersionChanges,
  })
  subscribeToEntityVersionChanges(
    @Context('webSocket') webSocket: WebSocket,
  ): AsyncIterableIterator<EntityVersionChange[]> {
    const stream = new EntityVersionUpdatesStream(() =>
      this.entityVersionSubscriptions.removeUpdateStream(webSocket),
    );

    this.entityVersionSubscriptions.addUpdateStream(webSocket, stream);

    return stream;
  }

  @Mutation('updateEntityVersionSubscriptions')
  updateEntityVersionSubscriptions(
    @Context('webSocket') webSocket: WebSocket | undefined,
    @Args('entitiesToWatch')
    entitiesToWatch: EntityVersionSubscriptionRequest[] | null | undefined,
    @Args('entityIdsToUnwatch')
    entityIdsToUnwatch: string[] | null | undefined,
  ): EntityVersionSubscriptionResponse {
    const subscribedEntityCount = this.entityVersionSubscriptions.updateSubscribedEntities(
      webSocket,
      entitiesToWatch ?? [],
      entityIdsToUnwatch ?? [],
    );

    return { subscribedEntityCount };
  }
}
