import type { PersistedBoard } from '../state/saved-boards.state';

export interface ResilienceOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
}

export interface SavedBoardsStorage {
  load(): readonly PersistedBoard[];
  save(boards: readonly PersistedBoard[]): void;
}
