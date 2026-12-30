export interface MigrationsLocation {
  readonly migrationsDirectory: string;
  readonly migrationsConfigFile: string;
  readonly migrationsStateTable: string;
  readonly migrationsStateSchema: string;
}

export interface Migration {
  readonly name: string;
}

export interface MigrationsResult {
  readonly revertedMigrations: string[];
  readonly appliedMigrations: string[];
}
