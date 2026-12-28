import type { EntityVersionChange } from '@herd/models';
import type { EntityVersionChangeListener } from '../../../eagles/entities/entity-version-subscriptions.types';
import { SubscriptionStream } from './subscription-stream';

export class EntityVersionUpdatesStream
  extends SubscriptionStream<EntityVersionChange[]>
  implements EntityVersionChangeListener
{
  private readonly pendingEntityVersionsById = new Map<string, string | null>();

  constructor(onClose: () => void) {
    super('entity_versions', onClose);
  }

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

    const entityVersionChanges = Array.from(this.pendingEntityVersionsById, ([id, version]) => ({
      id,
      version,
    }));
    this.pendingEntityVersionsById.clear();

    return entityVersionChanges;
  }
}
