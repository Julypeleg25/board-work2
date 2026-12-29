export interface MigrationFile {
  readonly name: string;
  readonly sql: string;
}

export interface SqlFiles {
  readonly bootstrap: string;
  readonly migrations: readonly MigrationFile[];
}

export interface MigrateResult {
  readonly appliedMigrations: readonly string[];
  readonly schemaVersion: string;
}
