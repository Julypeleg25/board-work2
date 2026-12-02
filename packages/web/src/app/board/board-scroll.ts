import { CdkVirtualScrollViewport, VirtualScrollStrategy } from '@angular/cdk/scrolling';
import { distinctUntilChanged, Subject } from 'rxjs';

const VIRTUAL_SCROLL_OVERSCAN_ROWS = 3;
const WHEEL_ROW_THRESHOLD = 24;
const MAX_WHEEL_ROWS_PER_EVENT = 3;

/** Fixed, known heights per physical row: compact headers/table rows and taller card rows. */
export class BoardScrollStrategy implements VirtualScrollStrategy {
  private viewport?: CdkVirtualScrollViewport;
  private rowOffsets = [0];
  private readonly visibleRowIndexSubject = new Subject<number>();
  readonly scrolledIndexChange = this.visibleRowIndexSubject.pipe(distinctUntilChanged());

  setHeights(heights: readonly number[]): void {
    this.rowOffsets = [0];
    for (const height of heights) this.rowOffsets.push(this.rowOffsets[this.rowOffsets.length - 1] + height);
    this.updateRenderedRange();
  }
  rowOffsetAt(index: number): number {
    return this.rowOffsets[Math.max(0, Math.min(index, this.rowOffsets.length - 1))];
  }
  rowIndexAtOffset(offset: number): number {
    let low = 0,
      high = Math.max(0, this.rowOffsets.length - 2);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (this.rowOffsets[mid] <= offset) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low;
  }
  attach(viewport: CdkVirtualScrollViewport): void {
    this.viewport = viewport;
    this.updateRenderedRange();
  }
  detach(): void {
    this.viewport = undefined;
  }
  onContentScrolled(): void {
    this.updateRenderedRange();
  }
  onDataLengthChanged(): void {
    this.updateRenderedRange();
  }
  onContentRendered(): void {}
  onRenderedOffsetChanged(): void {}
  scrollToIndex(index: number, behavior: ScrollBehavior): void {
    this.viewport?.scrollToOffset(this.rowOffsetAt(index), behavior);
  }
  private updateRenderedRange(): void {
    const viewport = this.viewport;
    if (!viewport) {
      return;
    }
    const count = this.rowOffsets.length - 1;
    const offset = viewport.measureScrollOffset();
    const first = this.rowIndexAtOffset(offset);
    const end = Math.min(
      count,
      this.rowIndexAtOffset(offset + viewport.getViewportSize()) + 1 + VIRTUAL_SCROLL_OVERSCAN_ROWS,
    );
    const start = Math.max(0, first - VIRTUAL_SCROLL_OVERSCAN_ROWS);
    viewport.setTotalContentSize(this.rowOffsetAt(count));
    viewport.setRenderedRange({ start: Math.min(start, count), end });
    viewport.setRenderedContentOffset(this.rowOffsetAt(start));
    this.visibleRowIndexSubject.next(first);
  }
}

/** Accumulate precision-wheel deltas; browser zoom and event ownership are handled by the element listener. */
export class RowWheelAccumulator {
  private remainder = 0;
  steps(delta: number): number {
    if (!Number.isFinite(delta)) {
      return 0;
    }
    if (Math.sign(delta) !== Math.sign(this.remainder)) {
      this.remainder = 0;
    }
    this.remainder += delta;
    const steps = Math.max(
      -MAX_WHEEL_ROWS_PER_EVENT,
      Math.min(MAX_WHEEL_ROWS_PER_EVENT, Math.trunc(this.remainder / WHEEL_ROW_THRESHOLD)),
    );
    // A saturated burst ends here; it must not preload a step in the next independent gesture.
    this.remainder =
      Math.abs(this.remainder) >= MAX_WHEEL_ROWS_PER_EVENT * WHEEL_ROW_THRESHOLD
        ? 0
        : this.remainder - steps * WHEEL_ROW_THRESHOLD;
    return steps === 0 ? 0 : steps; // Normalize negative zero after a small upward wheel movement.
  }
  reset(): void {
    this.remainder = 0;
  }
}
