import type { PersistedBoard } from '../state/saved-boards.state';

export interface SavedBoardsStorage {
  load(): readonly PersistedBoard[];
  save(boards: readonly PersistedBoard[]): void;
}
