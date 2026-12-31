import type { ChangedMigrations } from '@herd/sql-migrations';

export interface BoardStartResult {
  readonly changedMigrations: ChangedMigrations;
  readonly isBoardRestored: boolean;
}

export interface BoardRestoreResult {
  isBoardRestored: boolean;
}
