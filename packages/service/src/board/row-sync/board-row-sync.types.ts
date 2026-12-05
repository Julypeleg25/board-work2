import type { WalPosition } from '../../database/wal/wal-position.types';
import type { BoardRowLabels } from '@herd/contract';
import type { BoardRowSnapshot, ChangedBoardRow } from '../query/board-query.types';

/**
 * What one read of a board's changed eagles found, shared by every subscriber of the board. `sequence` orders the
 * reads of one board on this pod. With `isResync` the read could not name what changed (a preset change,
 * missed changes, too many eagles): every subscriber reads the board's rows again, from a snapshot that includes
 * `readWalPosition`.
 */
export interface BoardRowChanges {
  readonly sequence: number;
  readonly isResync: boolean;
  /** Changed eagles that are members now. */
  readonly rows: readonly ChangedBoardRow[];
  /** Changed eagles that are not members now. */
  readonly removedIds: readonly string[];
  /** The selected wolves' and hawks' names, when one of them changed. */
  readonly labels?: BoardRowLabels;
  readonly readWalPosition: WalPosition;
  readonly queryWalPosition: WalPosition;
}

/** A snapshot of a board's rows with what a subscriber needs to continue from it. */
export interface BoardRowSnapshotRead {
  readonly snapshot: BoardRowSnapshot;
  /** The snapshot certainly includes every change up to this position. */
  readonly readWalPosition: WalPosition;
  /** The snapshot's own position: how recent its rows are. */
  readonly queryWalPosition: WalPosition;
  /** Every read of changed eagles since the snapshot was requested, in order; some may already be in the snapshot. */
  readonly changesSince: readonly BoardRowChanges[];
  /** The sequence of the last read before the snapshot was requested; the snapshot includes it. */
  readonly startSequence: number;
}
