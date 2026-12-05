import { Args, Context, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql';
import type {
  EntityVersionChange,
  EntityVersionSubscriptionResponse,
  EntityVersionSubscriptionRequest,
  EagleEntity,
} from '@herd/contract';
import { GraphQLError } from 'graphql';
import type WebSocket from 'ws';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { EagleEntityRepository } from '../../eagles/entities/eagle-entity.repository';
import { EntityDataVersionSubscriptions } from '../../eagles/entities/entity-data-version-subscriptions';
import {
  EntityVersionStreamAlreadyActiveError,
  EntityVersionStreamRequiredError,
} from '../../eagles/entities/entity-data-version-subscriptions.errors';
import { entityIdsInputSchema, entitySubscriptionChangesInputSchema } from './graphql-input.schemas';
import { parseGraphQLInput } from './graphql-input.utils';
import { EntityVersionUpdatesStream } from './entity-version-updates-stream';
import { ENTITY_VERSION_STREAM_ERROR_CODE } from './graphql.constants';

@Resolver()
export class EagleEntityResolver {
  constructor(
    private readonly entityRepository: EagleEntityRepository,
    private readonly entityVersionSubscriptions: EntityDataVersionSubscriptions,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  @Query('eaglesByIds')
  async fetchEaglesByIds(
    @Args('ids') ids: string[],
    @Context('queryCancellationSignal') queryCancellationSignal: AbortSignal,
  ): Promise<EagleEntity[]> {
    const eagleIds = parseGraphQLInput(entityIdsInputSchema, ids);

    // An empty request needs no database connection or WAL wait.
    if (!eagleIds.length) return [];

    // Documents are at least as recent as the versions already sent to clients; each carries its own version.
    return this.databaseQueryFetcher.fetchQueryResult(
      (transaction) => this.entityRepository.fetchEaglesByIds(eagleIds, transaction),
      {
        cancellationSignal: queryCancellationSignal,
        requiredWalPosition: this.entityVersionSubscriptions.getLatestVersionWalPosition(),
      },
    );
  }

  @Subscription('entityVersionChanges', {
    resolve: (entityVersionChanges: EntityVersionChange[]) => entityVersionChanges,
  })
  subscribeToEntityVersionChanges(
    @Context('webSocket') webSocket: WebSocket,
  ): AsyncIterableIterator<EntityVersionChange[]> {
    const stream = new EntityVersionUpdatesStream(() =>
      this.entityVersionSubscriptions.closeUpdateStream(webSocket, stream),
    );

    try {
      this.entityVersionSubscriptions.openUpdateStream(webSocket, stream);
    } catch (error) {
      // Nothing was registered: the stream is discarded, and an existing stream on the socket stays open.
      if (error instanceof EntityVersionStreamAlreadyActiveError) {
        throw new GraphQLError(error.message, {
          extensions: { code: ENTITY_VERSION_STREAM_ERROR_CODE.ALREADY_ACTIVE },
        });
      }

      throw error;
    }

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

    try {
      const subscribedEntityCount = this.entityVersionSubscriptions.updateSubscribedEntities(
        webSocket,
        subscriptionChanges.entitiesToWatch,
        subscriptionChanges.entityIdsToUnwatch,
      );

      return { subscribedEntityCount };
    } catch (error) {
      if (error instanceof EntityVersionStreamRequiredError) {
        throw new GraphQLError(error.message, {
          extensions: { code: ENTITY_VERSION_STREAM_ERROR_CODE.REQUIRED },
        });
      }

      throw error;
    }
  }
}
