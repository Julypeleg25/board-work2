export type MigrationState = 'up' | 'down';

export interface MigrationConfig {
  readonly name: string;
  readonly state: MigrationState;
}

export interface MigrationsResult {
  readonly revertedMigrations: string[];
  readonly appliedMigrations: string[];
}

export interface CompletedMigration {
  readonly name: string;
}

export interface SqlMigration {
  readonly file: string;
}
