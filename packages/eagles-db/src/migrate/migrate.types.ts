export interface SqlFile {
  readonly name: string;
  readonly sql: string;
}

export interface SqlFiles {
  readonly bootstrap: string;
  readonly migrations: readonly SqlFile[];
}

export interface LockConnection {
  query(sql: string, values: readonly number[]): Promise<unknown>;
}

export interface MigrateResult {
  readonly appliedMigrations: readonly string[];
  readonly schemaVersion: string;
}
