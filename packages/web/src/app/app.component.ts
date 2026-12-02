import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import {
  BoardsActions,
  connectionFeature,
  hasBadge,
  MAX_OPEN_BOARDS,
  SavedBoard,
  SavedBoardsActions,
  savedBoardsFeature,
  selectBoards,
} from '@herd/client';
import { BoardComponent } from './board/board.component';
import { CardComponent } from './card/card.component';
import { LauncherComponent } from './launcher/launcher.component';
import { MapComponent } from './map/map.component';
import type { MapSelectionIntent } from './map/map-selection.types';

@Component({
  selector: 'herd-root',
  imports: [BoardComponent, CardComponent, LauncherComponent, MapComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  private readonly store = inject(Store);
  private readonly boards = this.store.selectSignal(selectBoards);
  protected readonly boardList = computed(() => Object.values(this.boards()));
  protected readonly connection = this.store.selectSignal(connectionFeature.selectState);
  protected readonly lastError = this.store.selectSignal(connectionFeature.selectLastError);
  protected readonly selectedEagleIds = signal<readonly string[]>([]);
  protected readonly detailId = signal<string | null>(null);
  private readonly saved = this.store.selectSignal(savedBoardsFeature.selectBoards);
  protected readonly closedBoards = computed(() =>
    Object.values(this.saved()).filter((board) => !board.open),
  );
  protected readonly atBoardLimit = computed(() => this.boardList().length >= MAX_OPEN_BOARDS);
  protected readonly hasBadge = hasBadge;
  protected readonly mapOpen = signal(true);
  protected reopen(board: SavedBoard): void {
    this.store.dispatch(
      BoardsActions.boardOpened({ boardId: board.boardId, rootLabel: board.rootLabel, query: board.query }),
    );
  }
  protected deleteBoard(boardId: string): void {
    this.store.dispatch(SavedBoardsActions.boardDeleted({ boardId }));
  }
  protected mapSelection(intent: MapSelectionIntent): void {
    if (intent.eagleId === null) {
      this.selectedEagleIds.set([]);
      return;
    }
    const ids = new Set(intent.toggle ? this.selectedEagleIds() : []);
    if (intent.toggle && ids.has(intent.eagleId)) {
      ids.delete(intent.eagleId);
    } else {
      ids.add(intent.eagleId);
    }
    this.selectedEagleIds.set([...ids]);
  }
}
