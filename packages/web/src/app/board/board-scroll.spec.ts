import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { BoardScrollStrategy, RowWheelAccumulator } from './board-scroll';

describe('mixed physical row scrolling', () => {
  it('uses actual header/card offsets and bounds the rendered range at large populations', () => {
    const strategy = new BoardScrollStrategy();
    strategy.setHeights([36, 148, 148, 36]);
    expect([0, 1, 2, 3, 4].map((index) => strategy.rowOffsetAt(index))).toEqual([0, 36, 184, 332, 368]);
    expect(strategy.rowIndexAtOffset(183)).toBe(1);
    expect(strategy.rowIndexAtOffset(184)).toBe(2);
    let range = { start: 0, end: 0 },
      total = 0;
    const viewport = {
      measureScrollOffset: () => 14800,
      getViewportSize: () => 444,
      setTotalContentSize: (value: number) => {
        total = value;
      },
      setRenderedRange: (value: typeof range) => {
        range = value;
      },
      setRenderedContentOffset: () => undefined,
    };
    strategy.attach(viewport as unknown as CdkVirtualScrollViewport);
    strategy.setHeights(Array.from({ length: 5000 }, () => 148));
    expect(total).toBe(740000);
    expect(range).toEqual({ start: 97, end: 107 });
    strategy.detach();
  });
  it('accumulates trackpad movement, bounds bursts and resets on direction change', () => {
    const wheel = new RowWheelAccumulator();
    expect([20, 20, 20, 20].map((delta) => wheel.steps(delta))).toEqual([0, 0, 0, 1]);
    expect(wheel.steps(800)).toBe(3);
    expect(wheel.steps(-20)).toBe(0);
    expect(wheel.steps(-60)).toBe(-1);
    wheel.reset();
    expect(wheel.steps(20)).toBe(0);
  });
  it('rejects invalid thresholds without corrupting the next gesture', () => {
    const wheel = new RowWheelAccumulator();
    for (const threshold of [0, -1, 0.5, NaN, Infinity])
      expect(() => wheel.steps(20, threshold)).toThrow('positive whole-pixel count');
    expect(wheel.steps(80)).toBe(1);
  });
  it('preserves zero movement, normalizes negative zero and ignores nonfinite deltas', () => {
    const wheel = new RowWheelAccumulator();
    expect(Object.is(wheel.steps(-1), 0)).toBe(true);
    for (const delta of [0, NaN, Infinity, -Infinity]) expect(wheel.steps(delta)).toBe(0);
    expect(wheel.steps(80)).toBe(1);
  });
});
