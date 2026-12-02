import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
const LAB = join(__dirname, '../../../../..');
const SOURCE_INDEX_FILE = 'db/board/14-board-source-indexes.sql';
/** The documented install order: the source index (file 14) exists before the triggers (file 12). */
const SCHEMA_FILES = [
  'db/init/01-schemas.sql',
  'db/init/02-source-tables.sql',
  'db/init/03-source-indexes.sql',
  'db/init/04-sync-counter.sql',
  'db/init/05-source-alignment.sql',
  'db/init/06-component-membership.sql',
  'db/board/10-board-tables.sql',
  'db/board/11-board-row-sync.sql',
  SOURCE_INDEX_FILE,
  'db/board/12-board-source-triggers.sql',
  'db/board/13-board-maintenance.sql',
];

/** More source eagles than any fixture creates: a database holding this many is not a disposable test database. */
const MAX_FIXTURE_EAGLES = 1_000;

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
const SEED = `
INSERT INTO herd."mooseEssence" (id, name) VALUES ('ess1','Granite');
INSERT INTO herd.moose (id, meadow, "biteCause", code, "isBlocked", "hasPartner", "isRestricted", "essenceId", location, pelt) VALUES
  ('${ID.m1}','North','Cause One','AB-100','true', true, false, 'ess1', ST_SetSRID(ST_MakePoint(34.78, 32.08), 4326), '{"name":"moose one"}'),
  ('${ID.m2}','South','Cause Two','AB-50%','false', false, false, NULL, ST_SetSRID(ST_MakePoint(35.21, 31.77), 4326), NULL),
  ('${ID.m3}','North',NULL,'ZZ-1',NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO herd.otter (id, name) VALUES ('${ID.t1}','River'), ('${ID.t2}', NULL);
INSERT INTO herd.owl (id, name, number) VALUES ('${ID.o1}','Owl One','O-1'), ('${ID.o2}','Owl Two','O-2');
INSERT INTO herd.boar (id, name, number) VALUES ('${ID.b1}','Boar One','B-1'), ('${ID.b2}','Boar Two','B-2');
INSERT INTO herd.fox (id, "denId", name, "owlCall", "owlId", "boarId", number) VALUES
  ('${ID.f1}','den1','Den One','Hoot','${ID.o1}','${ID.b1}','F-1'), ('${ID.f2}','den2','Den Two','Screech','${ID.o2}','${ID.b2}','F-2');
INSERT INTO herd.badger (id, ref, "mooseId", pelt) VALUES ('bd2','r2','${ID.m1}','{"part":"two"}'), ('bd1','r1','${ID.m1}','{"part":"one"}');
INSERT INTO herd.hawk (id, name) VALUES ('${ID.k1}','Hawk One'), ('${ID.k2}','Hawk Two');
INSERT INTO herd.wolf (id, name, "preyIds", "hawkIds") VALUES
  ('${ID.w1}','Pack A','{${ID.fc1},${ID.fc2},${ID.fcDangling}}','{${ID.k1}}'), ('${ID.w2}','Pack B','{${ID.fc2},${ID.fc5}}','{${ID.k2}}');
INSERT INTO herd.elephant (id, "callSign", "eagleIds") VALUES ('${ID.el1}','Tusk','{${ID.e1},${ID.e3}}');
INSERT INTO herd.preset (id, name, "foxIds", "owlIds", "boarIds") VALUES ('p1','Preset One','{${ID.f2}}','{}','{}');
INSERT INTO herd."eaglePolicy" (id, "eagleId") VALUES ('pol1','${ID.e1}');
INSERT INTO herd."eagleScore" (id, "eagleId", "campaignId") VALUES ('s1','${ID.e2}',7);
INSERT INTO zoo.hornet (id, trumpet) VALUES ('${ID.h1}','Sting');
INSERT INTO herd.eagle (id,"featherCode","mooseId","foxId","otterId","groveRank","huntStatus",clan,"isTimeCritical","hornetIds",
                        fang,tangle,"tangleReason","latestEventAt",remark,pelt,"reserveRank","trailStepNumber","approvalA","isGrazing","reducedEntity")
VALUES ('${ID.e1}','${ID.fc1}','${ID.m1}','den1','${ID.t1}',3,'NOT','meadow',true,'["${ID.h1}"]','bite','core','', '2026-11-17T08:00:00Z','a','{"p":1}',5,'2',NULL,false,'{}'),
       ('${ID.e2}','${ID.fc2}','${ID.m2}','den1',NULL,1,'FULL','ambush',false,'[]','claw','core','deep',NULL,NULL,'{}',1,'10',NULL,false,'{}'),
       ('${ID.e3}','${ID.fc3}','${ID.m3}','den2','${ID.t2}',1,'NOT',NULL,false,'[]',NULL,'',NULL,NULL,NULL,'{}',NULL,'1','ok',false,'{}'),
       ('${ID.e4}','${ID.fc4}',NULL,'den1',NULL,1,'NOT',NULL,false,'[]','tooth',NULL,NULL,NULL,NULL,'{}',NULL,NULL,NULL,false,'{}'),
       ('${ID.e5}','${ID.fc5}','${ID.m1}',NULL,NULL,2,NULL,NULL,false,'[]',NULL,NULL,NULL,NULL,NULL,'{}',NULL,NULL,NULL,false,'{}');
UPDATE herd.eagle SET "attackableIds"=ARRAY['r1','r2']::varchar[] WHERE id IN ('101','105');
UPDATE herd.eagle_sync SET dataversion = 100;
`;

/**
 * Loads the lab's schema files verbatim (through the pg driver: the trigger SQL contains `?` operators that knex
 * would read as bindings), then the seed, on a session from the explicitly supplied target pool.
 */
interface FixtureConnection {
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
}

/** The fixture drops three schemas: refuse a database that holds more than fixture-sized data. */
async function assertDisposableDatabase(client: FixtureConnection): Promise<void> {
  const existing = await client.query(`SELECT to_regclass('herd.eagle') IS NOT NULL AS has_eagle_table`);

  if (existing.rows[0]?.has_eagle_table !== true) return;

  const counted = await client.query(
    `SELECT count(*)::int AS eagle_count FROM (SELECT 1 FROM herd.eagle LIMIT ${MAX_FIXTURE_EAGLES + 1}) eagles`,
  );

  if (Number(counted.rows[0]?.eagle_count) > MAX_FIXTURE_EAGLES) {
    throw new Error(
      `Refusing to load the test fixture: herd.eagle holds more than ${MAX_FIXTURE_EAGLES} rows, so this is not a test database`,
    );
  }
}

export async function loadHerdFixture(db: Knex): Promise<void> {
  const client: FixtureConnection = await db.client.acquireConnection();
  try {
    await assertDisposableDatabase(client);
    await client.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await client.query(
      'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE',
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
