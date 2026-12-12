import { Args, Context, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql';
import type {
  EntityVersionChange,
  EntityVersionSubscriptionResponse,
  EntityVersionSubscriptionRequest,
  EagleEntity,
} from '@herd/contract';
import type WebSocket from 'ws';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { EagleEntityRepository } from '../../eagles/entities/eagle-entity.repository';
import { EntityDataVersionSubscriptions } from '../../eagles/entities/entity-data-version-subscriptions';
import { entityIdsInputSchema, entitySubscriptionChangesInputSchema } from './graphql-input.schemas';
import { parseGraphQLInput } from './graphql-input.utils';
import { EntityVersionUpdatesStream } from './entity-version-updates-stream';

@Resolver()
export class EagleEntityResolver {
  constructor(
    private readonly entityRepository: EagleEntityRepository,
    private readonly entityVersionSubscriptions: EntityDataVersionSubscriptions,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  @Query('eaglesByIds')
  async fetchEaglesByIds(@Args('ids') ids: string[]): Promise<EagleEntity[]> {
    const eagleIds = parseGraphQLInput(entityIdsInputSchema, ids);

    if (!eagleIds.length) return [];

    return this.databaseQueryFetcher.fetchQueryResult(
      'eaglesByIds',
      (transaction) => this.entityRepository.fetchEaglesByIds(eagleIds, transaction),
      { requiredWalPosition: this.entityVersionSubscriptions.getLatestVersionWalPosition() },
    );
  }

  @Subscription('entityVersionChanges', {
    resolve: (entityVersionChanges: EntityVersionChange[]) => entityVersionChanges,
  })
  subscribeToEntityVersionChanges(
    @Context('webSocket') webSocket: WebSocket,
  ): AsyncIterableIterator<EntityVersionChange[]> {
    const stream = new EntityVersionUpdatesStream(() =>
      this.entityVersionSubscriptions.closeUpdateStream(webSocket),
    );

    this.entityVersionSubscriptions.openUpdateStream(webSocket, stream);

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
    const subscriptionChanges = parseGraphQLInput(entitySubscriptionChangesInputSchema, {
      entitiesToWatch,
      entityIdsToUnwatch,
    });

    const subscribedEntityCount = this.entityVersionSubscriptions.updateSubscribedEntities(
      webSocket,
      subscriptionChanges.entitiesToWatch,
      subscriptionChanges.entityIdsToUnwatch,
    );

    return { subscribedEntityCount };
  }
}
