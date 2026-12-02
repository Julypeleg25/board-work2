import type { PersistedBoard } from '../state/saved-boards.state';

export interface ResilienceOptions {
  /** First reconnection delay of a failed or completed stream; doubles up to `maxDelayMs`. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
}

/** Where saved boards are kept between sessions (localStorage in the browser). */
export interface SavedBoardsStorage {
  load(): readonly PersistedBoard[];
  save(boards: readonly PersistedBoard[]): void;
}
