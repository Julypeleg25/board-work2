import { ScrollingModule, CdkVirtualScrollViewport, VIRTUAL_SCROLL_STRATEGY } from '@angular/cdk/scrolling';
import {
  afterNextRender,
  afterEveryRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { map, switchMap } from 'rxjs';
import { GroupOption } from '@herd/contract';
import {
  type BoardRow,
  BoardsActions,
  type CachedEagleView,
  getCachedEagleView,
  EMPTY,
  EagleViewsActions,
  eagleViewsFeature,
  missingEagleViewsFeature,
  selectBoard,
  selectBoardFilterOptions,
  selectBoardRows,
  withGroupBy,
  cardColumnsForWidth,
  packBoardCardRows,
  FilterOptionsPanelActions,
} from '@herd/client';
import {
  folderContents,
  MapActions,
  mapVisibilityFeature,
  selectFolderEyes,
} from '../map/map-visibility.state';
import { GROUP_OPTION_LABELS, GROUP_OPTIONS } from '../query-options';
import { BoardItemComponent } from './board-item.component';
import { BoardScrollStrategy, RowWheelAccumulator } from './board-scroll';
import { anchoredRowIndex, BOARD_LAYOUT, hasNativeKeyboardOwner, rowEntityIds } from './board-layout';
import type { BoardFocusTarget, DisplayRow } from './board-layout';

let nextViewportInstance = 0;
@Component({
  selector: 'herd-board',
  imports: [ScrollingModule, BoardItemComponent],
  providers: [
    { provide: BoardScrollStrategy, useFactory: () => new BoardScrollStrategy() },
    { provide: VIRTUAL_SCROLL_STRATEGY, useExisting: BoardScrollStrategy },
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './board.component.html',
  styleUrl: './board.component.css',
  host: {
    '[style.--board-card-gap.px]': 'layout.cardGap',
    '[style.--board-row-padding.px]': 'layout.horizontalPadding',
  },
})
export class BoardComponent {
  protected readonly layout = BOARD_LAYOUT;
  readonly boardId = input.required<string>();
  readonly selectedIds = input<readonly string[]>([]);
  readonly selectionChanged = output<string[]>();
  readonly detailRequested = output<string>();
  protected readonly mode = signal<'cards' | 'table'>('cards');
  protected readonly contextId = signal<string | null>(null);
  protected readonly filterOpen = signal(false);
  protected readonly groupLabels = GROUP_OPTION_LABELS;
  protected readonly groupOptions = GROUP_OPTIONS;
  private readonly store = inject(Store);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly scrollStrategy = inject(BoardScrollStrategy);
  private readonly destroy = inject(DestroyRef);
  private readonly containerWidth = signal(320);
  private readonly wheel = new RowWheelAccumulator();
  private selectionAnchor: string | undefined;
  private readonly viewportInstance = ++nextViewportInstance;
  private pendingFocus: BoardFocusTarget | undefined;
  private focusColumn = 0;
  private pendingAnimationFrame = 0;
  private pendingWheelRowIndex: number | undefined;
  private wheelDirection = 0;
  private previousRows: readonly DisplayRow[] = [];
  private readonly boardId$ = toObservable(this.boardId);
  private readonly boardState = toSignal(
    this.boardId$.pipe(switchMap((id) => this.store.select(selectBoard(id)))),
  );
  protected readonly board = computed(() =>
    this.boardState()?.boardId === this.boardId() ? this.boardState() : undefined,
  );
  private readonly rowState = toSignal(
    this.boardId$.pipe(
      switchMap((boardId) =>
        this.store.select(selectBoardRows(boardId)).pipe(map((rows) => ({ boardId, rows }))),
      ),
    ),
  );
  private readonly logicalRows = computed<readonly BoardRow[]>(() =>
    this.rowState()?.boardId === this.boardId() ? this.rowState()!.rows : EMPTY,
  );
  protected readonly columns = computed(() =>
    cardColumnsForWidth(
      Math.max(0, this.containerWidth() - 2 * BOARD_LAYOUT.horizontalPadding),
      BOARD_LAYOUT.cardMinWidth,
      BOARD_LAYOUT.cardGap,
    ),
  );
  protected readonly rows = computed<readonly DisplayRow[]>(() =>
    this.mode() === 'cards' ? packBoardCardRows(this.logicalRows(), this.columns()) : this.logicalRows(),
  );
  protected readonly levels = computed(() =>
    Array.from(
      { length: Math.min(20, Math.max(2, (this.board()?.query.groupBy.length ?? 0) + 1)) },
      (_unusedValue, itemIndex) => itemIndex,
    ),
  );
  protected readonly options = toSignal(
    this.boardId$.pipe(switchMap((id) => this.store.select(selectBoardFilterOptions(id)))),
  );
  protected readonly namedOptionGroups = computed(() => {
    const options = this.options()?.options;
    return options
      ? [
          { label: 'Otters', values: options.otters },
          { label: 'Wolves', values: options.wolves },
          { label: 'Hawks', values: options.hawks },
          { label: 'Boars', values: options.boars },
        ]
      : [];
  });
  protected readonly scalarOptionGroups = computed(() => {
    const options = this.options()?.options;
    return options
      ? [
          { label: 'Fangs', values: options.fangs },
          { label: 'Complexities', values: options.tangles },
          { label: 'Complexity reasons', values: options.tangleReasons },
        ]
      : [];
  });
  private readonly rowViews = this.store.selectSignal(eagleViewsFeature.selectROW);
  private readonly cardViews = this.store.selectSignal(eagleViewsFeature.selectCARD);
  private readonly missingEagleViews = this.store.selectSignal(
    missingEagleViewsFeature.selectMissingEagleViewsState,
  );
  private readonly shownOnMap = this.store.selectSignal(mapVisibilityFeature.selectShownOnMap);
  private readonly folderEyes = toSignal(
    this.boardId$.pipe(switchMap((id) => this.store.select(selectFolderEyes(id)))),
    { initialValue: {} as Record<string, boolean> },
  );
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);
  private readonly renderedRange = toSignal(
    toObservable(this.viewport).pipe(switchMap((viewport) => viewport.renderedRangeStream)),
    { initialValue: { start: 0, end: 0 } },
  );
  protected readonly selected = computed(() => new Set(this.selectedIds()));
  constructor() {
    // Only board identity owns teardown. Scroll, layout and mode update the same mounted consumer.
    effect((onCleanup) => {
      const consumerId = this.consumerId(this.boardId());
      untracked(() => {
        this.contextId.set(null);
        this.selectionAnchor = undefined;
        this.pendingFocus = undefined;
        this.focusColumn = 0;
        this.previousRows = [];
        this.resetWheel();
      });
      onCleanup(() => untracked(() => this.store.dispatch(EagleViewsActions.viewportClosed({ consumerId }))));
    });
    effect((onCleanup) => {
      const boardId = this.boardId();
      if (!this.filterOpen()) return;
      untracked(() => this.store.dispatch(FilterOptionsPanelActions.opened({ boardId })));
      onCleanup(() => untracked(() => this.store.dispatch(FilterOptionsPanelActions.closed({ boardId }))));
    });
    effect(() => {
      const rows = this.rows();
      untracked(() => {
        const viewport = this.viewport();
        const oldIndex = this.scrollStrategy.rowIndexAtOffset(viewport.measureScrollOffset());
        const next = anchoredRowIndex(this.previousRows, rows, oldIndex);
        this.scrollStrategy.setHeights(rows.map((row) => this.height(row)));
        this.scrollStrategy.scrollToIndex(next, 'auto');
        this.previousRows = rows;
        this.resetWheel();
      });
    });
    let previousViewport: { consumerId: string; view: 'CARD' | 'ROW'; ids: readonly string[] } | undefined;
    effect(() => {
      const boardId = this.boardId();
      const consumerId = this.consumerId(boardId);
      const view = this.mode() === 'cards' ? 'CARD' : 'ROW';
      const { start, end } = this.renderedRange();
      const ids = [
        ...new Set(
          this.rows()
            .slice(start, end)
            .flatMap((row) => [...rowEntityIds(row)]),
        ),
      ];
      if (
        previousViewport?.consumerId === consumerId &&
        previousViewport.view === view &&
        previousViewport.ids.length === ids.length &&
        previousViewport.ids.every((id, index) => id === ids[index])
      ) {
        return;
      }
      previousViewport = { consumerId, view, ids };
      untracked(() =>
        this.store.dispatch(EagleViewsActions.viewportChanged({ consumerId, boardId, view, eagleIds: ids })),
      );
    });
    afterEveryRender(() => this.applyPendingFocus());
    afterNextRender(() => {
      const viewport = this.viewport().elementRef.nativeElement;
      const observer = new ResizeObserver(() => {
        this.containerWidth.set(viewport.clientWidth);
        this.viewport().checkViewportSize();
      });
      observer.observe(viewport);
      const wheel = (event: WheelEvent) => this.onWheel(event);
      viewport.addEventListener('wheel', wheel, { passive: false });
      this.destroy.onDestroy(() => {
        observer.disconnect();
        viewport.removeEventListener('wheel', wheel);
      });
    });
    this.destroy.onDestroy(() => {
      this.resetWheel();
      this.pendingFocus = undefined;
    });
  }
  protected height(row: DisplayRow): number {
    return row.kind === 'eagles' ? BOARD_LAYOUT.cardRowHeight : BOARD_LAYOUT.compactRowHeight;
  }
  protected view(id: string): CachedEagleView | undefined {
    return getCachedEagleView(this.mode() === 'cards' ? this.cardViews() : this.rowViews(), id);
  }
  protected missing(id: string): boolean {
    return this.missingEagleViews()[`${this.mode() === 'cards' ? 'CARD' : 'ROW'}:${id}`] === true;
  }
  protected isShown(id: string): boolean {
    return this.shownOnMap()[id] === true;
  }
  protected isFolderShown(id: string): boolean {
    return this.folderEyes()[id] === true;
  }
  protected groupAt(level: number): GroupOption | '' {
    return this.board()?.query.groupBy[level] ?? '';
  }
  protected toggleEagle(id: string): void {
    this.store.dispatch(MapActions.eaglesToggled({ eagleIds: [id], show: !this.isShown(id) }));
  }
  protected toggleFolder(groupId: string): void {
    const board = this.board();
    if (!board?.result) {
      return;
    }
    this.store.dispatch(
      MapActions.folderToggled({
        ...folderContents(board.boardId, board.result, groupId),
        show: !this.isFolderShown(groupId),
      }),
    );
  }
  protected toggleGroup(groupId: string): void {
    this.store.dispatch(BoardsActions.groupToggled({ boardId: this.boardId(), groupId }));
  }
  protected groupingChanged(level: number, event: Event): void {
    const board = this.board();
    if (!board || !(event.target instanceof HTMLSelectElement)) {
      return;
    }
    const value = event.target.value;
    const groupOption = this.groupOptions.find((option) => option === value);
    if (value !== '' && groupOption === undefined) {
      return;
    }
    this.store.dispatch(
      BoardsActions.boardQueryChanged({
        boardId: board.boardId,
        query: withGroupBy(board.query, level, groupOption ?? ''),
      }),
    );
  }
  protected selectEagle(id: string, event: MouseEvent): void {
    const ids = this.logicalRows()
      .filter((row) => row.kind === 'eagle')
      .map((row) => row.eagleId);
    const selected = new Set(event.ctrlKey || event.metaKey ? this.selectedIds() : []);
    const anchor = ids.indexOf(this.selectionAnchor ?? ''),
      end = ids.indexOf(id);
    if (event.shiftKey && anchor >= 0 && end >= 0) {
      for (const item of ids.slice(Math.min(anchor, end), Math.max(anchor, end) + 1)) selected.add(item);
    } else if ((event.ctrlKey || event.metaKey) && selected.has(id)) {
      selected.delete(id);
    } else {
      selected.add(id);
    }
    if (!event.shiftKey) {
      this.selectionAnchor = id;
    }
    this.selectionChanged.emit([...selected]);
  }
  protected openContext(id: string): void {
    this.contextId.set(id);
    this.requestFocus({ kind: 'menu' });
  }
  protected closeContext(): void {
    const id = this.contextId();
    this.contextId.set(null);
    const row = this.rows().find((row) => id !== null && rowEntityIds(row).includes(id));
    this.requestFocus(
      row && id !== null ? { kind: 'row', rowId: row.rowId, eagleId: id } : { kind: 'viewport' },
    );
  }
  protected menuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeContext();
      return;
    }
    const items = Array.from(
      this.element.nativeElement.querySelectorAll<HTMLButtonElement>('[role=menu] button'),
    );
    const index = items.findIndex((item) => item === document.activeElement);
    const next =
      event.key === 'ArrowDown'
        ? (index + 1) % items.length
        : event.key === 'ArrowUp'
          ? (index - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : undefined;
    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus();
    }
  }
  protected saveContext(): void {
    const id = this.contextId();
    if (id) {
      this.store.dispatch(MapActions.eaglesSaved({ eagleIds: [id] }));
    }
    this.closeContext();
  }
  protected toggleOptions(): void {
    this.filterOpen.update((open) => !open);
  }
  protected trackRow(_index: number, row: DisplayRow): string {
    return row.rowId;
  }
  protected close(): void {
    this.resetWheel();
    this.pendingFocus = undefined;
    this.store.dispatch(BoardsActions.boardClosed({ boardId: this.boardId() }));
  }
  protected keydown(event: KeyboardEvent): void {
    const viewport = this.viewport();
    if (
      event.defaultPrevented ||
      event.altKey ||
      hasNativeKeyboardOwner(event.target) ||
      !viewport.elementRef.nativeElement.contains(document.activeElement)
    ) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      // Selection covers expanded logical entities, including unmounted rows; collapsed descendants stay excluded.
      this.selectionChanged.emit(
        this.logicalRows().flatMap((row) => (row.kind === 'eagle' ? [row.eagleId] : [])),
      );
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.contextId.set(null);
      this.pendingFocus = undefined;
      this.selectionChanged.emit([]);
      return;
    }
    if (event.ctrlKey || event.metaKey || this.rows().length === 0) {
      return;
    }
    const target = event.target instanceof Element ? event.target : undefined;
    const rowElement = target?.closest<HTMLElement>('[data-row-index]');
    const current = rowElement
      ? Number(rowElement.dataset['rowIndex'])
      : this.scrollStrategy.rowIndexAtOffset(viewport.measureScrollOffset());
    const currentRow = this.rows()[current];
    const cells = rowElement ? Array.from(rowElement.querySelectorAll<HTMLElement>('herd-board-item')) : [];
    const column = cells.findIndex((cell) => target !== undefined && cell.contains(target));
    if (column >= 0) this.focusColumn = column;
    let next: number | undefined;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (currentRow?.kind === 'group') {
        const expanded = event.key === 'ArrowRight';
        if (expanded !== currentRow.expanded) this.toggleGroup(currentRow.groupId);
        event.preventDefault();
        return;
      }
      const ids = rowEntityIds(currentRow);
      this.focusColumn = Math.max(
        0,
        Math.min(ids.length - 1, this.focusColumn + (event.key === 'ArrowRight' ? 1 : -1)),
      );
      next = current;
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      const direction = event.key === 'PageDown' ? 1 : -1;
      next = this.scrollStrategy.rowIndexAtOffset(
        this.scrollStrategy.rowOffsetAt(current) + direction * viewport.getViewportSize(),
      );
      if (next === current) next = current + direction;
    } else {
      next =
        event.key === 'ArrowDown'
          ? current + 1
          : event.key === 'ArrowUp'
            ? current - 1
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? this.rows().length - 1
                : undefined;
      if (event.key === 'Home') this.focusColumn = 0;
      if (event.key === 'End') this.focusColumn = Math.max(0, rowEntityIds(this.rows().at(-1)).length - 1);
    }
    if (next === undefined) return;
    event.preventDefault();
    this.resetWheel();
    const index = Math.max(0, Math.min(this.rows().length - 1, next));
    const row = this.rows()[index];
    const ids = rowEntityIds(row);
    const eagleId = ids[Math.min(this.focusColumn, ids.length - 1)];
    this.requestFocus({ kind: 'row', rowId: row.rowId, ...(eagleId === undefined ? {} : { eagleId }) });
    this.scrollStrategy.scrollToIndex(index, 'auto');
  }

  private consumerId(boardId: string): string {
    // Instances can coexist in docked/popup hosts without releasing each other's viewport.
    return `board:${boardId}:viewport:${this.viewportInstance}`;
  }
  private resetWheel(): void {
    cancelAnimationFrame(this.pendingAnimationFrame);
    this.pendingAnimationFrame = 0;
    this.pendingWheelRowIndex = undefined;
    this.wheelDirection = 0;
    this.wheel.reset();
  }
  private requestFocus(target: BoardFocusTarget): void {
    this.pendingFocus = target;
    this.viewport().elementRef.nativeElement.focus({ preventScroll: true });
  }
  private applyPendingFocus(): void {
    const pending = this.pendingFocus;
    if (!pending || this.destroy.destroyed) return;
    const viewport = this.viewport().elementRef.nativeElement;
    if (!this.element.nativeElement.contains(document.activeElement)) {
      this.pendingFocus = undefined;
      return;
    }
    let element: HTMLElement | null | undefined;
    if (pending.kind === 'menu') {
      element = this.element.nativeElement.querySelector<HTMLElement>('[role=menu] button');
    } else if (pending.kind === 'row') {
      const index = this.rows().findIndex((row) => row.rowId === pending.rowId);
      const range = this.viewport().getRenderedRange();
      if (index >= 0 && (index < range.start || index >= range.end)) return;
      const row = Array.from(viewport.querySelectorAll<HTMLElement>('[data-row-id]')).find(
        (row) => row.dataset['rowId'] === pending.rowId,
      );
      const cell =
        pending.eagleId === undefined
          ? row
          : Array.from(row?.querySelectorAll<HTMLElement>('[data-eagle-id]') ?? []).find(
              (cell) => cell.dataset['eagleId'] === pending.eagleId,
            );
      element = cell?.querySelector<HTMLElement>('[data-primary], .group');
    }
    this.pendingFocus = undefined;
    (element ?? viewport).focus({ preventScroll: true });
  }
  private onWheel(event: WheelEvent): void {
    if (
      event.ctrlKey ||
      event.metaKey ||
      !Number.isFinite(event.deltaY) ||
      !Number.isFinite(event.deltaX) ||
      !event.deltaY ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ) {
      return;
    }
    if (hasNativeKeyboardOwner(event.target)) {
      return;
    }
    const viewport = this.viewport(),
      offset = viewport.measureScrollOffset();
    for (
      let element = event.target instanceof Element ? event.target : null;
      element && element !== viewport.elementRef.nativeElement;
      element = element.parentElement
    ) {
      if (
        /(auto|scroll)/.test(getComputedStyle(element).overflowY) &&
        element.scrollHeight > element.clientHeight &&
        ((event.deltaY > 0 && element.scrollTop < element.scrollHeight - element.clientHeight - 1) ||
          (event.deltaY < 0 && element.scrollTop > 0))
      )
        return;
    }
    const maximum = Math.max(
      0,
      this.scrollStrategy.rowOffsetAt(this.rows().length) - viewport.getViewportSize(),
    );
    if (maximum === 0 || (event.deltaY < 0 && offset <= 0) || (event.deltaY > 0 && offset >= maximum - 1)) {
      this.resetWheel();
      return;
    }
    const direction = Math.sign(event.deltaY);
    if (this.wheelDirection && direction !== this.wheelDirection) this.resetWheel();
    this.wheelDirection = direction;
    event.preventDefault();
    const delta =
      event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.getViewportSize() : 1);
    const steps = this.wheel.steps(delta);
    if (!steps) {
      return;
    }
    this.pendingWheelRowIndex = Math.max(
      0,
      Math.min(
        this.rows().length - 1,
        (this.pendingWheelRowIndex ?? this.scrollStrategy.rowIndexAtOffset(offset)) + steps,
      ),
    );
    if (this.pendingAnimationFrame) {
      return;
    }
    this.pendingAnimationFrame = requestAnimationFrame(() => {
      this.pendingAnimationFrame = 0;
      if (this.pendingWheelRowIndex !== undefined) {
        this.scrollStrategy.scrollToIndex(this.pendingWheelRowIndex, 'auto');
      }
      this.pendingWheelRowIndex = undefined;
    });
  }
}
