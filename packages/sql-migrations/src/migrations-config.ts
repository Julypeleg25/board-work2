import { readFileSync } from 'node:fs';
import { migrationsConfigSchema } from './migrations-config.schema';
import type { MigrationConfig } from './migrations-config.types';
import { listMigrationNames } from './sql-migration-source';
import type { SqlMigrationsLocation } from './sql-migrations.types';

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

export const loadMigrationsConfig = ({
  migrationsDirectory,
  migrationsConfigFile,
}: SqlMigrationsLocation): MigrationConfig[] => {
  try {
    return parseMigrationsConfig(
      readFileSync(migrationsConfigFile, 'utf8'),
      listMigrationNames(migrationsDirectory),
    );
  } catch (error) {
    throw new Error(`${migrationsConfigFile}: ${(error as Error).message}`, { cause: error });
  }
};
