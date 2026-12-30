export interface SqlMigration {
  readonly name: string;
}

export interface AppliedMigration {
  readonly name: string;
}

export interface MigrationsResult {
  readonly revertedMigrations: string[];
  readonly appliedMigrations: string[];
}
