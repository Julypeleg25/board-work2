import type { EntityVersionChange } from '@herd/contract';
import type { EntityVersionUpdateStream } from '../../eagles/entities/entity-data-version-subscriptions.types';
import { SubscriptionStream } from './subscription-stream';

/**
 * One connection's entityVersionChanges stream. Pending versions keep only the latest version per subscribed entity,
 * and versions that are no longer relevant are removed when subscriptions change. After collecting the versions of
 * one fetch, the subscriptions notify the stream once, so the reader receives all of them as one update.
 */
export class EntityVersionUpdatesStream
  extends SubscriptionStream<EntityVersionChange[]>
  implements EntityVersionUpdateStream
{
  private readonly pendingEntityVersionsById = new Map<string, string | null>();

  setPendingEntityVersion(entityId: string, version: string | null): void {
    this.pendingEntityVersionsById.set(entityId, version);
  }

  notifyPendingVersions(): void {
    this.onUpdateAvailable();
  }

  removePendingEntityVersions(entityIds: Iterable<string>): void {
    for (const entityId of entityIds) {
      this.pendingEntityVersionsById.delete(entityId);
    }
  }

  protected getNextUpdate(): EntityVersionChange[] | undefined {
    if (!this.pendingEntityVersionsById.size) return;

    const entityVersionChanges = Array.from(
      this.pendingEntityVersionsById,
      ([id, version]) => ({ id, version }),
    );
    this.pendingEntityVersionsById.clear();

    return entityVersionChanges;
  }

  protected clearPendingUpdates(): void {
    this.pendingEntityVersionsById.clear();
  }
}
