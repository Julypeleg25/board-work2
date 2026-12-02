import type { EntityVersionSubscriptionRequest } from '@herd/contract';
import type { EntitySubscriptionChanges, CurrentEntityVersion } from './entity-data-version-subscriptions.types';

/**
 * Works out which subscribed IDs a request removes and which it adds. Removing IDs that are not subscribed does
 * nothing. An ID that is both removed and added stays subscribed with the newly sent version; duplicates count once.
 */
export const getEntitySubscriptionChanges = (
  currentVersionsByEntityId: ReadonlyMap<string, CurrentEntityVersion>,
  entitiesToSubscribe: readonly EntityVersionSubscriptionRequest[],
  entityIdsToUnsubscribe: readonly string[],
): EntitySubscriptionChanges => {
  const idsToUnsubscribe = new Set<string>();

  for (const entityId of entityIdsToUnsubscribe) {
    if (currentVersionsByEntityId.has(entityId)) idsToUnsubscribe.add(entityId);
  }

  const currentVersionsToSubscribe = new Map<string, CurrentEntityVersion>();

  for (const { id: entityId, version: sentVersion } of entitiesToSubscribe) {
    if (currentVersionsToSubscribe.has(entityId)) continue;

    const isResubscribed = idsToUnsubscribe.delete(entityId);
    if (!isResubscribed && currentVersionsByEntityId.has(entityId)) continue;

    currentVersionsToSubscribe.set(entityId, sentVersion);
  }

  return { entityIdsToUnsubscribe: idsToUnsubscribe, currentVersionsToSubscribe };
};
