import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { migrateDatabase } from '@herd/eagles-db';
import { Knex } from 'knex';
import { createDatabasePool } from '../../src/database/database-pool.factory';
import type { QueryRows } from '../../src/database/sql.types';

interface FixtureConnection {
  query(sql: string): Promise<QueryRows<Record<string, unknown>>>;
}

interface InstallSequence {
  source: string[];
}

const findRepositoryRoot = (start: string): string => {
  let directory = start;

  while (true) {
    const manifest = join(directory, 'package.json');

    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === 'herd-board') {
      if (!existsSync(join(directory, 'db/install-sequence.json'))) {
        throw new Error('Herd SQL installation sequence missing from this repository');
      }

      return directory;
    }

    const parent = dirname(directory);
    if (parent === directory) throw new Error('Herd SQL installation sequence not found');

    directory = parent;
  }
};

export const TEST_DATABASE_URL = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';

export const REPOSITORY_ROOT = findRepositoryRoot(__dirname);

export const ID = {
  e1: '101',
  e2: '102',
  e3: '103',
  e5: '105',
} as const;

const SOURCE_FILES = (
  JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'db/install-sequence.json'), 'utf8')) as InstallSequence
).source;
const SEED = readFileSync(join(REPOSITORY_ROOT, 'db/seed/herd-fixture.sql'), 'utf8');

const readSchemaFile = (file: string): string => readFileSync(join(REPOSITORY_ROOT, file), 'utf8');

const assertDisposableDatabase = async (client: FixtureConnection): Promise<void> => {
  const result = await client.query(`SELECT shobj_description(oid, 'pg_database') AS marker,
    pg_is_in_recovery() AS replica FROM pg_database WHERE datname = current_database()`);

  if (result.rows[0]?.marker !== 'herd-disposable-test' || result.rows[0]?.replica !== false) {
    throw new Error('Refusing fixture reset outside the marked disposable Herd primary');
  }
};

export const createTestKnex = (): Knex =>
  createDatabasePool({
    url: TEST_DATABASE_URL,
    maxConnections: 2,
    acquireTimeoutMs: 5000,
    statementTimeoutMs: 10_000,
    applicationName: 'herd-board-integration-test',
  });

const useConnection = async (db: Knex, work: (client: FixtureConnection) => Promise<void>): Promise<void> => {
  const client: FixtureConnection = await db.client.acquireConnection();

  try {
    await work(client);
  } finally {
    await db.client.releaseConnection(client);
  }
};

export const loadHerdFixture = async (db: Knex): Promise<void> => {
  await useConnection(db, async (client) => {
    await assertDisposableDatabase(client);
    await client.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await client.query(
      'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE',
    );
    for (const file of SOURCE_FILES) await client.query(readSchemaFile(file));
  });

  await migrateDatabase(db);

  await useConnection(db, async (client) => {
    await client.query(SEED);
    await client.query('CALL board.rebuild()');
    await client.query('TRUNCATE board.change_log, board.eagle_sync_queue; ANALYZE board.eagle_row');
  });
};
