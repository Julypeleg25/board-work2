export interface MigrationsLocation {
  readonly migrationsDirectory: string;
  readonly migrationsConfigFile: string;
  readonly migrationsStateTable: string;
  readonly migrationsStateSchema: string;
}

export type TransactionSettings = Readonly<Record<string, string>>;

export interface Migration {
  readonly name: string;
}

export interface AppliedMigration {
  readonly name: string;
  readonly timesApplied: number;
}

export interface ChangedMigrations {
  readonly revertedMigrations: string[];
  readonly appliedMigrations: string[];
}
