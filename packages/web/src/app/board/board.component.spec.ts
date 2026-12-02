import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, vi } from 'vitest';
import { provideStore, Store } from '@ngrx/store';
import { BoardQuery } from '@herd/contract';
import {
  BoardsActions,
  boardsFeature,
  eagleViewportsFeature,
  eagleViewsFeature,
  eagleAbsenceFeature,
  EagleViewsActions,
  FilterOptionsPanelActions,
  filterOptionsFeature,
  mapVisibilityFeature,
} from '@herd/client';
import { BoardComponent } from './board.component';

const query = (groupBy: BoardQuery['groupBy']): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { wolfIds: ['w1'] },
  filters: {},
  groupBy,
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 500,
});

async function render(groupBy: BoardQuery['groupBy']) {
  TestBed.configureTestingModule({
    imports: [BoardComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideStore({
        [boardsFeature.name]: boardsFeature.reducer,
        [eagleViewsFeature.name]: eagleViewsFeature.reducer,
        [eagleAbsenceFeature.name]: eagleAbsenceFeature.reducer,
        [eagleViewportsFeature.name]: eagleViewportsFeature.reducer,
        [filterOptionsFeature.name]: filterOptionsFeature.reducer,
        [mapVisibilityFeature.name]: mapVisibilityFeature.reducer,
      }),
    ],
  });
  const store = TestBed.inject(Store);
  store.dispatch(BoardsActions.boardOpened({ boardId: 'b1', rootLabel: 'Wolves', query: query(groupBy) }));
  const fixture = TestBed.createComponent(BoardComponent);
  fixture.componentRef.setInput('boardId', 'b1');
  await fixture.whenStable();
  return { fixture, store, element: fixture.nativeElement as HTMLElement };
}

describe('BoardComponent', () => {
  // jsdom lacks the browser scrollTo API used by CDK; layout itself is a browser acceptance gate.
  beforeEach(() =>
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() }),
  );
  afterEach(() => Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo'));
  it('changes view ownership and releases it when destroyed', async () => {
    const { fixture, store, element } = await render([]);
    const dispatch = vi.spyOn(store, 'dispatch');
    Array.from(element.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Table')!
      .click();
    await fixture.whenStable();
    expect(dispatch).toHaveBeenCalledWith(EagleViewsActions.viewportClosed({ consumerId: 'board:b1:cards' }));
    expect(dispatch).toHaveBeenCalledWith(
      EagleViewsActions.viewportChanged({
        consumerId: 'board:b1:table',
        boardId: 'b1',
        view: 'ROW',
        eagleIds: [],
      }),
    );
    fixture.destroy();
    expect(dispatch).toHaveBeenCalledWith(EagleViewsActions.viewportClosed({ consumerId: 'board:b1:table' }));
  });

  it('opens selection-scoped options only on demand and closes them on destruction', async () => {
    const { fixture, store, element } = await render([]);
    const dispatch = vi.spyOn(store, 'dispatch');
    expect(dispatch).not.toHaveBeenCalledWith(FilterOptionsPanelActions.opened({ boardId: 'b1' }));
    Array.from(element.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Filter options')!
      .click();
    await fixture.whenStable();
    expect(dispatch).toHaveBeenCalledWith(FilterOptionsPanelActions.opened({ boardId: 'b1' }));
    fixture.destroy();
    expect(dispatch).toHaveBeenCalledWith(FilterOptionsPanelActions.closed({ boardId: 'b1' }));
  });

  beforeEach(() =>
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
        unobserve(): void {}
      },
    ),
  );
  afterEach(() => vi.unstubAllGlobals());
  it('shows the grouping the board was opened with (WEB-04)', async () => {
    const { element } = await render(['FANG', 'WOLF']);
    const [first, second] = Array.from(element.querySelectorAll('select'));
    expect(first.value).toBe('FANG');
    expect(second.value).toBe('WOLF');
  });

  it('disables the second level until the first is set', async () => {
    const { element } = await render([]);
    const [, second] = Array.from(element.querySelectorAll('select'));
    expect(second.disabled).toBe(true);
  });

  it('changes the grouping through the query, never repeating an option', async () => {
    const { element, store } = await render(['FANG', 'WOLF']);
    const dispatched: unknown[] = [];
    const original = store.dispatch.bind(store);
    store.dispatch = ((action) => {
      dispatched.push(action);
      return original(action as never);
    }) as typeof store.dispatch;
    const first = element.querySelector('select')!;
    first.value = 'WOLF';
    first.dispatchEvent(new Event('change'));
    expect(dispatched).toContainEqual(
      expect.objectContaining({
        type: BoardsActions.boardQueryChanged.type,
        boardId: 'b1',
        query: query(['WOLF']),
      }),
    );
  });

  it('labels its controls with what they act on', async () => {
    const { element } = await render([]);
    const labels = Array.from(element.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));
    expect(labels).toContain('Show Wolves on the map');
    expect(labels).toContain('Close Wolves');
  });
});
