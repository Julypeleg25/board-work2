import { readFileSync } from 'node:fs';
import { MIGRATIONS_CONFIG_FILE } from './database-migrations.constants';
import { migrationsConfigSchema } from './migrations-config.schema';
import type { MigrationConfig } from './migrations-config.types';
import { listMigrationNames } from './sql-migration-source';

export const parseMigrationsConfig = (json: string, migrationNames: readonly string[]): MigrationConfig[] => {
  const parsedConfig = migrationsConfigSchema.safeParse(JSON.parse(json));

  if (!parsedConfig.success) {
    throw new Error(
      `Invalid migrations configuration:\n- ${parsedConfig.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n- ')}`,
    );
  }

  const configuredNames = parsedConfig.data.map(({ name }) => name);

  if (configuredNames.join() !== migrationNames.join()) {
    throw new Error(
      `Invalid migrations configuration: it must list every migration once, in order.\nConfigured: ${configuredNames.join(', ')}\nMigrations: ${migrationNames.join(', ')}`,
    );
  }

  return parsedConfig.data;
};

export const loadMigrationsConfig = (): MigrationConfig[] =>
  parseMigrationsConfig(readFileSync(MIGRATIONS_CONFIG_FILE, 'utf8'), listMigrationNames());
