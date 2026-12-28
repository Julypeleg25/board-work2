import { join } from 'node:path';

export const SQL_DIRECTORY = join(__dirname, '..', '..', 'sql');
export const BOOTSTRAP_FILE = 'bootstrap.sql';
export const MIGRATIONS_DIRECTORY = 'migrations';
export const SQL_FILE_EXTENSION = '.sql';

export const BOARD_SCHEMA = 'board';
export const MIGRATION_TABLE = 'schema_migration';

export const MIGRATION_LOCK_CLASS = 20_261_228;
export const MIGRATION_LOCK_OBJECT = 1;
