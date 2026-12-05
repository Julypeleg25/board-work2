import type { BoardCountQuery, Sort } from '@herd/contract';
import { boardRowFetches } from '../../common/metrics/metrics';
import { CHANGE_KIND } from '../../database/change-log/change-event.constants';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import { LABEL_SOURCE_TABLE } from '../query/query-dependencies.constants';
import { getRequiredWalPosition, hasReachedWalPosition } from '../../database/wal/wal-position.utils';
import type { BoardQueryFetcher } from '../query/board-query-fetcher';
import type { SharedQueryFetchResult } from '../shared-queries/shared-query.types';
import type { BoardRowChanges, BoardRowSnapshotRead } from './board-row-sync.types';

/**
 * More changed eagles than this in one read, and every subscriber reads the board's rows again. Higher than for boards
 * kept in the pod: reading the rows again costs every client a full snapshot, not the pod one query.
 */
const MAX_CHANGED_EAGLES = 20_000;

interface SnapshotInFlight {
  readonly read: Promise<BoardRowSnapshotRead>;
  readonly changesSince: BoardRowChanges[];
}

/**
 * One board whose rows are kept by its clients, not by the pod. The pod holds the board's selection and filters and
 * nothing per member: for the eagles that changed it asks the read database which are members now, and every
 * subscriber is sent those rows and the ids of the others to remove if present. Changes are coalesced by eagle while
 * they wait. A renamed wolf or hawk sends the selected labels again. Anything else that does not name eagles (a
 * preset change, missed changes, new dependency keys, too many eagles at once) asks every subscriber to read the
 * board's rows again.
 *
 * Boards that differ only in grouping or sort share one instance: membership does not depend on them. A snapshot is
 * read per sort (its chunks are in the board's eagle order) and shared by the subscribers that ask while it is being
 * read; it is not kept afterwards.
 */
export class BoardRowSync {
  private readonly pendingEagleIds = new Set<string>();
  private isResyncRequired = false;
  private isLabelReadRequired = false;
  private sequence = 0;
  private lastQueryWalPosition?: WalPosition;
  private readonly snapshotsInFlightBySort = new Map<string, SnapshotInFlight>();

  constructor(
    private readonly query: BoardCountQuery,
    private readonly boardQueryFetcher: BoardQueryFetcher,
    private readonly getLastNotifiedWalPosition: () => WalPosition | undefined,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  /** Whether changes noted since the last read started still wait to be read. */
  get hasPendingWork(): boolean {
    return this.isResyncRequired || this.isLabelReadRequired || this.pendingEagleIds.size > 0;
  }

  /** Records what the next read must cover; without named changes, every subscriber reads the board again. */
  noteInvalidation(changes: readonly ChangeEvent[] | undefined): void {
    if (!changes) {
      this.isResyncRequired = true;
      return;
    }

    for (const change of changes) {
      if (change.kind === CHANGE_KIND.EAGLE) this.pendingEagleIds.add(change.entityId);
      // A renamed wolf or hawk changes the selected labels only; the eagles listing it arrive as their own changes.
      else if (
        change.kind === CHANGE_KIND.SOURCE_ROW &&
        (change.sourceTable === LABEL_SOURCE_TABLE.WOLF || change.sourceTable === LABEL_SOURCE_TABLE.HAWK)
      ) {
        this.isLabelReadRequired = true;
      } else this.isResyncRequired = true;
    }
  }

  /**
   * Takes the pending eagles and reads which of them are members now. Changes arriving meanwhile stay pending for
   * the next read; a failed read puts its work back.
   */
  async fetchChanges(
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardRowChanges>> {
    const isResync = this.isResyncRequired || this.pendingEagleIds.size > MAX_CHANGED_EAGLES;
    const takenEagleIds = [...this.pendingEagleIds];
    const isLabelRead = this.isLabelReadRequired;
    this.pendingEagleIds.clear();
    this.isResyncRequired = false;
    this.isLabelReadRequired = false;

    try {
      // A resync reads no rows or labels here: each subscriber's new snapshot includes them.
      const changedEagleIds = isResync ? [] : takenEagleIds;
      const fetchResult = await this.boardQueryFetcher.fetchChangedBoardRows(
        this.query,
        changedEagleIds,
        isLabelRead && !isResync,
        requiredWalPosition,
        cancellationSignal,
      );
      const { rows, labels } = fetchResult.queryResult;
      const memberIds = new Set(rows.map((row) => row.id));
      const changes: BoardRowChanges = {
        sequence: (this.sequence += 1),
        isResync,
        rows,
        removedIds: changedEagleIds.filter((eagleId) => !memberIds.has(eagleId)),
        labels,
        readWalPosition: fetchResult.readWalPosition,
        queryWalPosition: fetchResult.queryWalPosition,
      };

      this.lastQueryWalPosition = fetchResult.queryWalPosition;
      for (const snapshot of this.snapshotsInFlightBySort.values()) snapshot.changesSince.push(changes);
      boardRowFetches.inc({ mode: isResync ? 'resync' : changedEagleIds.length ? 'changes' : labels ? 'labels' : 'idle' });

      return { ...fetchResult, queryResult: changes };
    } catch (error) {
      for (const eagleId of takenEagleIds) this.pendingEagleIds.add(eagleId);
      if (isResync) this.isResyncRequired = true;
      if (isLabelRead) this.isLabelReadRequired = true;
      throw error;
    }
  }

  /**
   * Every member's row in the given eagle order, from a snapshot that includes `requiredWalPosition` and every read
   * of changed eagles made before the call. A snapshot already being read for the same sort is joined when it turns
   * out to include the required position.
   */
  async fetchSnapshot(sort: Sort, requiredWalPosition?: WalPosition): Promise<BoardRowSnapshotRead> {
    const sortKey = `${sort.field} ${sort.direction}`;
    const inFlight = this.snapshotsInFlightBySort.get(sortKey);

    if (inFlight) {
      // A failed read is retried by its own callers; this caller starts or joins another.
      const read = await inFlight.read.catch(() => undefined);

      if (read && hasReachedWalPosition(read.readWalPosition, requiredWalPosition)) return read;
      if (this.snapshotsInFlightBySort.has(sortKey)) return this.fetchSnapshot(sort, requiredWalPosition);
    }

    const changesSince: BoardRowChanges[] = [];
    const startSequence = this.sequence;
    // Later than every change sent to listeners and every read of changed eagles so far, on any read replica.
    const snapshotWalPosition = [this.getLastNotifiedWalPosition(), this.lastQueryWalPosition].reduce(
      (required, position) => (position ? getRequiredWalPosition(required, position) : required),
      requiredWalPosition,
    );
    const snapshotInFlight: SnapshotInFlight = {
      changesSince,
      read: this.boardQueryFetcher
        .fetchBoardRowSnapshot({ ...this.query, groupBy: [], sort }, snapshotWalPosition, this.shutdownSignal)
        .then((fetchResult) => ({
          snapshot: fetchResult.queryResult,
          readWalPosition: fetchResult.readWalPosition,
          queryWalPosition: fetchResult.queryWalPosition,
          changesSince,
          startSequence,
        }))
        .finally(() => {
          if (this.snapshotsInFlightBySort.get(sortKey) === snapshotInFlight) {
            this.snapshotsInFlightBySort.delete(sortKey);
          }
        }),
    };

    this.snapshotsInFlightBySort.set(sortKey, snapshotInFlight);
    boardRowFetches.inc({ mode: 'snapshot' });

    return snapshotInFlight.read;
  }
}
