import {
  countBoardDeltaIds,
  diffBoardResults,
  type BoardDelta,
  type BoardResult,
  type BoardUpdateEvent,
} from '@herd/contract';
import { boardUpdateEvents } from '../../common/metrics/metrics';
import { SubscriptionStream } from './subscription-stream';

/** A delta naming more ids than this share of the displayed eagles is sent as a snapshot. */
const MAX_DELTA_SHARE = 0.5;

/**
 * The delta between two results of one shared board, computed once for all its subscriptions: they usually hold the
 * same previous result and are sent the same next one. Results are never modified, so their identity is the key.
 */
const latestDeltaByPreviousResult = new WeakMap<BoardResult, { next: BoardResult; delta: BoardDelta }>();

const getBoardDelta = (previous: BoardResult, next: BoardResult): BoardDelta => {
  const latest = latestDeltaByPreviousResult.get(previous);

  if (latest?.next === next) return latest.delta;

  const delta = diffBoardResults(previous, next);
  latestDeltaByPreviousResult.set(previous, { next, delta });

  return delta;
};

const countDisplayedEagles = (result: BoardResult): number => {
  let count = result.eagleIds.length;

  for (const groupId in result.groups) count += result.groups[groupId].eagleIds.length;

  return count;
};

/**
 * One subscription's board as a snapshot followed by deltas. Only the latest unread result is kept, and the delta is
 * computed when the reader asks for it, from the result this subscription was sent last: a slow reader skips
 * intermediate results without ever missing a version.
 */
export class BoardUpdatesStream extends SubscriptionStream<BoardUpdateEvent> {
  private pendingResult?: BoardResult;
  private sentResult?: BoardResult;
  private version = 0;

  constructor(
    private readonly boardId: string,
    onClose: () => void,
  ) {
    super(onClose);
  }

  onBoardResult(result: BoardResult): void {
    this.pendingResult = result;
    this.onUpdateAvailable();
  }

  protected getNextUpdate(): BoardUpdateEvent | undefined {
    const result = this.pendingResult;

    if (!result) return undefined;

    this.pendingResult = undefined;
    const previous = this.sentResult;
    this.sentResult = result;
    this.version += 1;

    if (previous) {
      const delta = getBoardDelta(previous, result);

      if (countBoardDeltaIds(delta) <= countDisplayedEagles(result) * MAX_DELTA_SHARE) {
        boardUpdateEvents.inc({ kind: 'delta' });

        return {
          kind: 'delta',
          boardId: this.boardId,
          version: this.version,
          baseVersion: this.version - 1,
          delta,
        };
      }
    }

    boardUpdateEvents.inc({ kind: 'snapshot' });

    return { kind: 'snapshot', boardId: this.boardId, version: this.version, result };
  }

  protected clearPendingUpdates(): void {
    this.pendingResult = undefined;
    this.sentResult = undefined;
  }
}
