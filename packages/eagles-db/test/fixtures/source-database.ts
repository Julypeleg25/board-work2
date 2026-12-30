import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import {
  ACQUIRE_TIMEOUT_MS,
  MAX_CONNECTIONS,
  NO_STATEMENT_TIMEOUT_MS,
} from '../../src/database/database-pool.constants';
import { createDatabasePool } from '../../src/database/database-pool.factory';

interface InstallSequence {
  source: string[];
}

interface DatabaseMarkerRow {
  marker: string | null;
  replica: boolean;
}

const REPOSITORY_ROOT = join(__dirname, '../../../..');

const SOURCE_FILES = (
  JSON.parse(readFileSync(join(REPOSITORY_ROOT, 'db/install-sequence.json'), 'utf8')) as InstallSequence
).source;

const SEED = readFileSync(join(REPOSITORY_ROOT, 'db/seed/herd-fixture.sql'), 'utf8');

export const TEST_DATABASE_URL = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';

export const createTestPool = (): Knex =>
  createDatabasePool({
    url: TEST_DATABASE_URL,
    maxConnections: MAX_CONNECTIONS,
    acquireTimeoutMs: ACQUIRE_TIMEOUT_MS,
    statementTimeoutMs: NO_STATEMENT_TIMEOUT_MS,
    applicationName: 'herd-eagles-db-integration-test',
  });

export const loadSeededSource = async (pool: Knex): Promise<void> => {
  const { rows } = await pool.raw<{ rows: DatabaseMarkerRow[] }>(
    `SELECT shobj_description(oid, 'pg_database') AS marker, pg_is_in_recovery() AS replica
       FROM pg_database WHERE datname = current_database()`,
  );

  if (rows[0]?.marker !== 'herd-disposable-test' || rows[0]?.replica !== false) {
    throw new Error('Refusing fixture reset outside the marked disposable Herd primary');
  }

  const client = await pool.client.acquireConnection();

  try {
    await client.query(
      `CREATE EXTENSION IF NOT EXISTS postgis;
       DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE;
       DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE;
       DROP TABLE IF EXISTS public.eagles_db_migrations, public.eagles_db_migrations_lock`,
    );
    for (const file of SOURCE_FILES) await client.query(readFileSync(join(REPOSITORY_ROOT, file), 'utf8'));
    await client.query(SEED);
  } finally {
    await pool.client.releaseConnection(client);
  }
};
