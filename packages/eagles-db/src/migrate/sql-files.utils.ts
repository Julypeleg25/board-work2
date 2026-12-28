import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BOOTSTRAP_FILE, MIGRATIONS_DIRECTORY, SQL_FILE_EXTENSION } from './migrate.constants';
import type { SqlFiles } from './migrate.types';

const readSql = (path: string): string => readFileSync(path, 'utf8');

export const readSqlFiles = (sqlDirectory: string): SqlFiles => {
  const migrationsDirectory = join(sqlDirectory, MIGRATIONS_DIRECTORY);
  const migrations = readdirSync(migrationsDirectory)
    .filter((name) => name.endsWith(SQL_FILE_EXTENSION))
    .sort()
    .map((name) => ({ name, sql: readSql(join(migrationsDirectory, name)) }));

  if (migrations.length === 0) throw new Error(`No migration found in ${migrationsDirectory}`);

  return { bootstrap: readSql(join(sqlDirectory, BOOTSTRAP_FILE)), migrations };
};
