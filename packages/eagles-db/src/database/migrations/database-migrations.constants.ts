import { join } from 'node:path';

export const MIGRATIONS_DIRECTORY = join(__dirname, '..', '..', '..', 'sql', 'migrations');

export const MIGRATIONS_CONFIG_FILE = join(__dirname, '..', '..', '..', 'sql', 'migrations.json');

export const UP_FILE_NAME = 'up.sql';

export const DOWN_FILE_NAME = 'down.sql';

export const MIGRATION_TABLE = 'eagles_db_migrations';
export const MIGRATION_SCHEMA = 'public';
