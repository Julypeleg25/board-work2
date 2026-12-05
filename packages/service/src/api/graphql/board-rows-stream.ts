import { Logger } from '@nestjs/common';
import type { BoardRowLabels, BoardRowsEvent, Sort } from '@herd/contract';
import { formatErrorSummary } from '../../common/error-log.utils';
import type { BoardRowSync } from '../../board/row-sync/board-row-sync';
import type { BoardRowChanges, BoardRowSnapshotRead } from '../../board/row-sync/board-row-sync.types';
import type { BoardRowSnapshot } from '../../board/query/board-query.types';
import { boardRowsSent } from '../../common/metrics/metrics';
import { hasReachedWalPosition } from '../../database/wal/wal-position.utils';
import type { WalPosition } from '../../database/wal/wal-position.types';
import { FETCH_RETRY_DELAY_MS } from '../../database/database-query-fetcher/database-query-fetcher.constants';
import { SubscriptionStream } from './subscription-stream';

const logger = new Logger('BoardRowsStream');
const debug = (message: string): void => {
  if (process.env.HERD_BOARD_ROWS_DEBUG === '1') logger.warn(message);
};

/**
 * One subscription's board rows: a snapshot in chunks, then the changed rows and removed ids. Changes that wait for
 * a slow reader are merged by eagle, so the stream holds at most one pending entry per changed eagle and nothing per
 * member once the snapshot is sent. While a snapshot is being read, changes are kept aside; those the snapshot
 * already includes are dropped when it arrives.
 */
export class BoardRowsStream extends SubscriptionStream<BoardRowsEvent> {
  private rowSync?: BoardRowSync;
  private snapshot?: BoardRowSnapshot;
  private snapshotAsOf = '0';
  private nextChunkIndex = 0;
  private readonly pendingRows = new Map<string, { readonly row: string; readonly asOf: string }>();
  private pendingLabels?: BoardRowLabels;
  private readonly pendingRemovedIds = new Set<string>();
  private changesDuringSnapshotRead: BoardRowChanges[] = [];
  private isSnapshotBeingRead = true;
  private lastAppliedSequence = 0;
  private sequence = 0;
  private retryTimer?: NodeJS.Timeout;
  private isStopped = false;

  constructor(
    private readonly boardId: string,
    private readonly sort: Sort,
    onClose: () => void,
  ) {
    super(onClose);
  }

  /** Called once, after the stream listens to the board's changes. */
  start(rowSync: BoardRowSync): void {
    this.rowSync = rowSync;
    this.readSnapshot(undefined);
  }

  onChanges(changes: BoardRowChanges): void {
    if (changes.isResync) debug(`${this.boardId} resync event ${changes.sequence} loading=${this.isSnapshotBeingRead}`);
    if (this.isSnapshotBeingRead) this.changesDuringSnapshotRead.push(changes);
    else this.applyChanges(changes);

    this.onUpdateAvailable();
  }

  protected getNextUpdate(): BoardRowsEvent | undefined {
    const snapshot = this.snapshot;

    if (snapshot) {
      const chunkIndex = this.nextChunkIndex;
      const isLastChunk = chunkIndex === snapshot.chunks.length - 1;
      this.nextChunkIndex += 1;
      if (isLastChunk) this.snapshot = undefined;
      if (isLastChunk || chunkIndex === 0) debug(`${this.boardId} chunk ${chunkIndex} of ${snapshot.chunks.length}`);
      if (chunkIndex === 0) boardRowsSent.inc({ kind: 'snapshot' }, snapshot.total);

      return {
        kind: 'snapshot',
        boardId: this.boardId,
        sequence: (this.sequence += 1),
        reset: chunkIndex === 0,
        complete: isLastChunk,
        total: snapshot.total,
        rows: snapshot.chunks[chunkIndex],
        asOf: this.snapshotAsOf,
        labels: chunkIndex === 0 ? snapshot.labels : undefined,
      };
    }

    // Changes follow the snapshot they apply to.
    if (this.isSnapshotBeingRead) return undefined;
    if (!this.pendingRows.size && !this.pendingRemovedIds.size && !this.pendingLabels) return undefined;

    const pendingRows = [...this.pendingRows.values()];
    const event: BoardRowsEvent = {
      kind: 'changes',
      boardId: this.boardId,
      sequence: (this.sequence += 1),
      rows: `[${pendingRows.map((pending) => pending.row).join(',')}]`,
      rowAsOf: pendingRows.map((pending) => pending.asOf),
      removedIds: [...this.pendingRemovedIds],
      labels: this.pendingLabels,
    };

    boardRowsSent.inc({ kind: 'changes' }, this.pendingRows.size);
    boardRowsSent.inc({ kind: 'removed' }, this.pendingRemovedIds.size);
    this.pendingRows.clear();
    this.pendingRemovedIds.clear();
    this.pendingLabels = undefined;

    return event;
  }

  protected clearPendingUpdates(): void {
    this.isStopped = true;
    clearTimeout(this.retryTimer);
    this.snapshot = undefined;
    this.pendingRows.clear();
    this.pendingRemovedIds.clear();
    this.changesDuringSnapshotRead = [];
  }

  /** A snapshot not sent in full yet is dropped: the new one starts the membership again. */
  private readSnapshot(requiredWalPosition: WalPosition | undefined): void {
    this.isSnapshotBeingRead = true;
    this.snapshot = undefined;
    debug(`${this.boardId} readSnapshot required=${requiredWalPosition?.lsn}`);
    this.rowSync!.fetchSnapshot(this.sort, requiredWalPosition).then(
      (read) => this.onSnapshotRead(read),
      (error) => {
        if (this.isStopped) return;

        logger.warn(`Board rows snapshot failed, retrying: ${formatErrorSummary(error)}`);

        this.retryTimer = setTimeout(() => this.readSnapshot(requiredWalPosition), FETCH_RETRY_DELAY_MS);
      },
    );
  }

  private onSnapshotRead(read: BoardRowSnapshotRead): void {
    debug(`${this.boardId} onSnapshotRead stopped=${this.isStopped} total=${read.snapshot.total} chunks=${read.snapshot.chunks.length} start=${read.startSequence} since=${read.changesSince.map((c) => c.sequence + (c.isResync ? 'R' : '')).join(',')} buffered=${this.changesDuringSnapshotRead.map((c) => c.sequence + (c.isResync ? 'R' : '')).join(',')}`);
    if (this.isStopped) return;

    // Whatever waited belongs to the membership this snapshot replaces.
    this.pendingRows.clear();
    this.pendingRemovedIds.clear();
    this.pendingLabels = undefined;
    this.snapshot = read.snapshot;
    this.snapshotAsOf = String(read.queryWalPosition.lsn);
    this.nextChunkIndex = 0;
    this.isSnapshotBeingRead = false;
    this.lastAppliedSequence = read.startSequence;

    const laterChanges = [...read.changesSince, ...this.changesDuringSnapshotRead];
    this.changesDuringSnapshotRead = [];

    for (const changes of laterChanges) {
      // One of them asked for another snapshot: the rest wait for it.
      if (this.isSnapshotBeingRead) this.changesDuringSnapshotRead.push(changes);
      else if (hasReachedWalPosition(read.readWalPosition, changes.queryWalPosition)) this.skipChanges(changes);
      else this.applyChanges(changes);
    }

    this.onUpdateAvailable();
  }

  private skipChanges(changes: BoardRowChanges): void {
    this.lastAppliedSequence = Math.max(this.lastAppliedSequence, changes.sequence);
  }

  /** Each read of changed eagles is applied once, in order. */
  private applyChanges(changes: BoardRowChanges): void {
    if (changes.sequence <= this.lastAppliedSequence) return;

    this.lastAppliedSequence = changes.sequence;

    if (changes.isResync) {
      this.readSnapshot(changes.readWalPosition);
      return;
    }

    const asOf = String(changes.queryWalPosition.lsn);

    if (changes.labels) this.pendingLabels = changes.labels;
    for (const { id, row } of changes.rows) {
      this.pendingRows.set(id, { row, asOf });
      this.pendingRemovedIds.delete(id);
    }
    for (const eagleId of changes.removedIds) {
      this.pendingRows.delete(eagleId);
      this.pendingRemovedIds.add(eagleId);
    }
  }
}
