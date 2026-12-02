import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Knex } from 'knex';
import { createDatabasePool } from '../../src/database/database-pool.factory';

/** Connection for integration tests. Start the database with `npm run db:test:up`. */
export function createTestKnex(poolMax = 2): Knex {
  return createDatabasePool({
    url: testUrl(),
    maxConnections: poolMax,
    acquireTimeoutMs: 5000,
    statementTimeoutMs: 10_000,
    applicationName: 'herd-board-integration-test',
  });
}

function testUrl(): string {
  return process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';
}

/** The board lab's database files are the single source of truth for the schema (`db/init`, `db/board`). */
const LAB = findRepositoryRoot(__dirname);
function findRepositoryRoot(start: string): string {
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
}
const sequence = JSON.parse(readFileSync(join(LAB, 'db/install-sequence.json'), 'utf8')) as {
  source: string[];
  board: string[];
};
const SCHEMA_FILES = [...sequence.source, ...sequence.board];
const SOURCE_INDEX_FILE = 'db/board/14-board-source-indexes.sql';

function readSchemaFile(file: string): string {
  const sql = readFileSync(join(LAB, file), 'utf8');
  // A file is sent as one multi-statement query, which PostgreSQL runs as one transaction; CONCURRENTLY cannot run
  // there, and on the empty fixture table the plain build gives the same index.
  return file === SOURCE_INDEX_FILE ? sql.replace('CREATE INDEX CONCURRENTLY', 'CREATE INDEX') : sql;
}

/** Synthetic fixture IDs. Source identities themselves may be any nonempty string. */
export const ID = {
  e1: '101',
  e2: '102',
  e3: '103',
  e4: '104',
  e5: '105',
  m1: '201',
  m2: '202',
  m3: '203',
  f1: '301',
  f2: '302',
  o1: '401',
  o2: '402',
  b1: '501',
  b2: '502',
  t1: '601',
  t2: '602',
  w1: '701',
  w2: '702',
  k1: '801',
  k2: '802',
  el1: '1001',
  h1: '1101',
  fc1: '00000000-0000-4000-8000-000000000001',
  fc2: '00000000-0000-4000-8000-000000000002',
  fc3: '00000000-0000-4000-8000-000000000003',
  fc4: '00000000-0000-4000-8000-000000000004',
  fc5: '00000000-0000-4000-8000-000000000005',
  fcDangling: '00000000-0000-4000-8000-0000000000ff',
} as const;

/**
 * A small, hand-checkable herd:
 * - foxes f1 (den1, boar b1, owl o1) and f2 (den2, boar b2, owl o2);
 * - wolves w1 [fc1, fc2, dangling] with hawk k1, and w2 [fc2, fc5] with hawk k2;
 * - eagles e1–e5; e4 has no moose and never appears on a board.
 * The triggers installed with the schema project every row into `board.eagle_row` as it is inserted.
 */
const SEED = readFileSync(join(LAB, 'db/seed/herd-fixture.sql'), 'utf8');

/**
 * Loads the lab's schema files verbatim (through the pg driver: the trigger SQL contains `?` operators that knex
 * would read as bindings), then the seed, on a session from the explicitly supplied target pool.
 */
interface FixtureConnection {
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
}

/** Only the database explicitly marked by the owned local test environment may be reset. */
async function assertDisposableDatabase(client: FixtureConnection): Promise<void> {
  const result = await client.query(`SELECT shobj_description(oid, 'pg_database') AS marker,
    pg_is_in_recovery() AS replica FROM pg_database WHERE datname = current_database()`);
  if (result.rows[0]?.marker !== 'herd-disposable-test' || result.rows[0]?.replica !== false) {
    throw new Error('Refusing fixture reset outside the marked disposable Herd primary');
  }
}

export async function loadHerdFixture(db: Knex): Promise<void> {
  const client: FixtureConnection = await db.client.acquireConnection();
  try {
    await assertDisposableDatabase(client);
    await client.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await client.query(
      'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE',
    );
    for (const file of SCHEMA_FILES) await client.query(readSchemaFile(file));
    await client.query(SEED);
    // the seed inserted eagles before their wolves, elephants and policies were visible to their triggers in some
    // orders; a rebuild makes the flat rows exact whatever the insert order
    await client.query('CALL board.rebuild()');
    await client.query('TRUNCATE board.change_log, board.eagle_sync_queue; ANALYZE board.eagle_row');
  } finally {
    await db.client.releaseConnection(client);
  }
}
