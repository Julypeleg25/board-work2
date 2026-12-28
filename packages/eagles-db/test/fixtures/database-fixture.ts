import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Knex } from 'knex';
import { Client } from 'pg';
import { createPrimaryDatabase } from '../../src/database/primary-database';
import { migrateDatabase } from '../../src/migrate/migrate';
import { SQL_DIRECTORY } from '../../src/migrate/migrate.constants';

interface InstallSequence {
  source: string[];
}

const findRepositoryRoot = (start: string): string => {
  let directory = start;

  while (!existsSync(join(directory, 'db/install-sequence.json'))) {
    const parent = dirname(directory);

    if (parent === directory) throw new Error('Herd SQL installation sequence not found');

    directory = parent;
  }

  return directory;
};

export const REPOSITORY_ROOT = findRepositoryRoot(__dirname);

export const TEST_DATABASE_URL = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';

const SOURCE_FILES = (
  JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'db/install-sequence.json'), 'utf8')) as InstallSequence
).source;

const DISPOSABLE_DATABASE_SQL = `SELECT shobj_description(oid, 'pg_database') AS marker, pg_is_in_recovery() AS replica
  FROM pg_database WHERE datname = current_database()`;
const DROP_SCHEMAS_SQL =
  'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE';

export const connectTestClient = async (): Promise<Client> => {
  const client = new Client({ connectionString: TEST_DATABASE_URL, application_name: 'herd-eagles-db-test' });

  await client.connect();

  return client;
};

export const createTestDatabase = (): Knex => createPrimaryDatabase(TEST_DATABASE_URL);

export const installSourceSchema = async (client: Client): Promise<void> => {
  const database = (await client.query<{ marker: string | null; replica: boolean }>(DISPOSABLE_DATABASE_SQL))
    .rows[0];

  if (database?.marker !== 'herd-disposable-test' || database.replica !== false) {
    throw new Error('Refusing fixture reset outside the marked disposable Herd primary');
  }

  await client.query(DROP_SCHEMAS_SQL);

  for (const file of SOURCE_FILES) {
    await client.query(readFileSync(join(REPOSITORY_ROOT, file), 'utf8'));
  }
};

export const copySqlDirectory = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'herd-eagles-db-sql-'));

  cpSync(SQL_DIRECTORY, directory, { recursive: true });

  return directory;
};

export const removeSqlDirectory = (directory: string): void =>
  rmSync(directory, { recursive: true, force: true });

const SEED = readFileSync(join(REPOSITORY_ROOT, 'db/seed/herd-fixture.sql'), 'utf8');

export const installSeededSource = async (client: Client): Promise<void> => {
  await installSourceSchema(client);
  await client.query(SEED);
};

export const readMigration = (name: string): string =>
  readFileSync(join(SQL_DIRECTORY, 'migrations', name), 'utf8');

export const installSeededBoard = async (client: Client, database: Knex): Promise<void> => {
  await installSourceSchema(client);
  await migrateDatabase(database);
  await client.query(SEED);
  await client.query('CALL board.rebuild()');
  await client.query('TRUNCATE board.change_log, board.eagle_sync_queue');
};

export const waitUntil = async (isReached: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;

  while (!(await isReached())) {
    if (Date.now() > deadline) throw new Error('The expected state was not reached in time');

    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
