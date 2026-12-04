// Parity of the aggregator-maintained flat table with a full recompute, after every kind of source change.
// Needs its own disposable database (the fixture is reinstalled without triggers):
//   docker run -d --name herd-aggregator-test-db -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:55443:5432 postgis/postgis:14-3.4
//   psql: COMMENT ON DATABASE postgres IS 'herd-disposable-test'
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGGREGATORS } from '../src/aggregators';
import { build } from '../src/build';
import { Runner } from '../src/runner';
import { verify } from '../src/verify';

const ROOT = join(__dirname, '../../..');
const pool = new Pool({
  connectionString: process.env.AGGREGATOR_TEST_PG_URL ?? 'postgres://postgres@127.0.0.1:55443/postgres',
  max: 8,
  options: '-c timezone=UTC',
});
let runner: Runner;

const syncTable = (table: string) => (table === 'hornet' ? 'zoo.hornet_sync' : `herd."${table}_sync"`);
const bumps = new Map<string, string>();

/** Bumps `<table>_sync` the way a replicator does, whatever type its dataversion column has. */
async function bump(client: PoolClient | Pool, table: string): Promise<void> {
  let expression = bumps.get(table);
  if (!expression) {
    const [schema, name] = table === 'hornet' ? ['zoo', 'hornet_sync'] : ['herd', `${table}_sync`];
    const { rows } = await pool.query(
      `SELECT data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND column_name='dataversion'`,
      [schema, name],
    );
    expression = rows[0].data_type.startsWith('timestamp') ? 'clock_timestamp()' : 'dataversion + 1';
    bumps.set(table, expression);
  }
  await client.query(`UPDATE ${syncTable(table)} SET dataversion = ${expression}`);
}

/** One replicator transaction: the write, its monitor rows and the sync bump. */
async function write(table: string, sql: string, params: unknown[] = []): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ids = (await client.query<{ id: string }>(sql + ' RETURNING id', params)).rows.map((row) => row.id);
    await monitor(client, table, ids);
    await client.query('COMMIT');
    return ids;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function monitor(client: PoolClient, table: string, ids: string[]): Promise<void> {
  const monitorTable = table === 'hornet' ? 'zoo.hornet_monitor' : `herd."${table}_monitor"`;
  await client.query(`INSERT INTO ${monitorTable} ("rowId", op) SELECT unnest($1::varchar[]), 'U'`, [ids]);
  await bump(client, table);
}

/** Waits until every aggregator has read its monitor to the end and the twin-less tables were compared again. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 250));
  for (let quiet = 0; quiet < 2; ) {
    quiet = (await runner.isIdle()) ? quiet + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

async function expectParity(): Promise<void> {
  await settle();
  const result = await verify(pool);
  expect({ missing: result.missing, extra: result.extra, different: result.different, examples: result.examples }).toEqual({
    missing: 0,
    extra: 0,
    different: 0,
    examples: [],
  });
}

const flat = async (eagleId: string) =>
  (await pool.query('SELECT * FROM board.eagle_row WHERE eagle_id = $1', [eagleId])).rows[0];
const changeLog = async () =>
  (await pool.query('SELECT kind, eagle_id, operation, keys, impact, changed_fields, source_table FROM board.change_log ORDER BY sequence')).rows;
const clearLog = () => pool.query('TRUNCATE board.change_log');

beforeAll(async () => {
  const marker = await pool.query(
    `SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`,
  );
  if (marker.rows[0]?.marker !== 'herd-disposable-test') throw new Error('Refusing to reset an unmarked database');
  const sequence = JSON.parse(readFileSync(join(ROOT, 'db/install-sequence.json'), 'utf8'));
  await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
  await pool.query(
    'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE',
  );
  for (const file of [...sequence.source, ...sequence.boardAggregator])
    await pool.query(readFileSync(join(ROOT, file), 'utf8').replace('CREATE INDEX CONCURRENTLY', 'CREATE INDEX'));
  await pool.query(readFileSync(join(ROOT, 'db/seed/herd-fixture.sql'), 'utf8'));
  await build(pool, AGGREGATORS, 500, 2);
  await clearLog();
  runner = new Runner(pool, AGGREGATORS, {
    pollIntervalMs: 20,
    fullCheckIntervalMs: 100,
    monitorBatchSize: 2000,
    eagleChunkSize: 500,
    gapGraceMs: 200,
    gapMaxWaitMs: 60_000,
  });
  await runner.start();
}, 60_000);

afterAll(async () => {
  await runner?.stop();
  await pool.end();
});

describe('aggregator-maintained flat table', () => {
  it('installs no trigger on any source table', async () => {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS triggers FROM pg_trigger source_trigger
         JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
        WHERE NOT source_trigger.tgisinternal AND trigger_function.pronamespace = 'board'::regnamespace`,
    );
    expect(rows[0].triggers).toBe(0);
  });

  it('builds the fixture exactly', async () => {
    await expectParity();
    expect((await flat('101')).wolf_names).toEqual(['Pack A']);
  });

  it('eagle: a scalar edit changes the row and logs the changed fields', async () => {
    await clearLog();
    await write('eagle', `UPDATE herd.eagle SET "huntStatus"='ACTIVE', fang='F9', "updatedAt"=now() WHERE id='101'`);
    await expectParity();
    const row = await flat('101');
    expect([row.hunt_status, row.fang]).toEqual(['ACTIVE', 'F9']);
    expect(Number(row.eagle_seq)).toBeGreaterThan(0);
    const log = await changeLog();
    const flatChange = log.find((entry) => entry.impact === 3);
    expect(flatChange.changed_fields).toEqual(['fang', 'hunt_status']);
    expect(flatChange.keys).toEqual(expect.arrayContaining(['eagle:101', 'fox:301', 'wolf:701']));
    expect(log.some((entry) => entry.impact === 2 && entry.keys[0] === 'eagle:101')).toBe(true);
  });

  it('eagle: a re-upsert with identical values writes no flat row, only an entity-data change', async () => {
    await clearLog();
    const before = await flat('102');
    await write('eagle', `UPDATE herd.eagle SET fang=fang, pelt='{"revision":7}', "updatedAt"=now() WHERE id='102'`);
    await expectParity();
    expect(await flat('102')).toEqual(before);
    expect((await changeLog()).map((entry) => entry.impact)).toEqual([2]);
  });

  it('eagle: reference changes pull in the other parts', async () => {
    await write('eagle', `UPDATE herd.eagle SET "mooseId"='202', "foxId"='den2', "otterId"='602' WHERE id='101'`);
    await expectParity();
    expect((await flat('101')).fox_name).toBe('Den Two');
    await write('eagle', `UPDATE herd.eagle SET "featherCode"='00000000-0000-4000-8000-000000000005' WHERE id='104'`);
    await write('eagle', `UPDATE herd.eagle SET "elephantIds"='["1001"]', "hornetIds"='["1101","1101"]' WHERE id='105'`);
    await expectParity();
    expect((await flat('105')).elephant_call_signs).toEqual(['Tusk']);
  });

  it('eagle: inserts and deletes', async () => {
    await clearLog();
    await write(
      'eagle',
      `INSERT INTO herd.eagle (id,"featherCode","mooseId","foxId","isGrazing","isTimeCritical",pelt,"reducedEntity")
       VALUES ('106','00000000-0000-4000-8000-000000000002','201','den1',false,false,'{}','{}')`,
    );
    await expectParity();
    expect((await flat('106')).wolf_ids).toEqual(['701', '702']);
    await write('eagle', `DELETE FROM herd.eagle WHERE id='106'`);
    await expectParity();
    expect(await flat('106')).toBeUndefined();
    expect((await changeLog()).some((entry) => entry.operation === 'D' && entry.eagle_id === '106')).toBe(true);
  });

  it('moose: edit, delete and reinsert', async () => {
    await write('moose', `UPDATE herd.moose SET meadow='West', location=ST_SetSRID(ST_MakePoint(35,31),4326) WHERE id='201'`);
    await expectParity();
    await write('moose', `DELETE FROM herd.moose WHERE id='203'`);
    await expectParity();
    expect((await flat('103')).moose_exists).toBe(false);
    await write('moose', `INSERT INTO herd.moose (id, meadow, code) VALUES ('203','North','ZZ-2')`);
    await expectParity();
  });

  it('otter: a rename changes rows and filter options; payload churn does neither', async () => {
    await clearLog();
    await write('otter', `UPDATE herd.otter SET pelt='{"revision":1}', "updatedAt"=now() WHERE id='601'`);
    await expectParity();
    expect((await changeLog()).some((entry) => entry.impact === 4 || entry.impact === 3)).toBe(false);
    await write('otter', `UPDATE herd.otter SET name='Delta' WHERE id='602'`);
    await expectParity();
    expect((await changeLog()).some((entry) => entry.impact === 4 && entry.keys[0] === 'options:*')).toBe(true);
  });

  it('fox and boar: rename, den move, boar move, delete', async () => {
    await write('fox', `UPDATE herd.fox SET name='Den Uno', "owlCall"='Whoo' WHERE id='301'`);
    await expectParity();
    await write('fox', `UPDATE herd.fox SET "boarId"='502' WHERE id='301'`);
    await expectParity();
    await write('boar', `UPDATE herd.boar SET name='Boar Deux' WHERE id='502'`);
    await expectParity();
    expect((await flat('102')).boar_name).toBe('Boar Deux');
    await write('fox', `UPDATE herd.fox SET "denId"='den9' WHERE id='302'`);
    await expectParity();
    await write('fox', `UPDATE herd.fox SET "denId"='den2' WHERE id='302'`);
    await write('fox', `DELETE FROM herd.fox WHERE id='301'`);
    await expectParity();
  });

  it('wolf and hawk: membership, hawks, names, delete, insert', async () => {
    await clearLog();
    await write('wolf', `UPDATE herd.wolf SET "preyIds"=array_append("preyIds",'00000000-0000-4000-8000-000000000003') WHERE id='701'`);
    await expectParity();
    expect((await changeLog()).some((entry) => entry.source_table === 'wolf')).toBe(false); // labels unchanged
    await write('wolf', `UPDATE herd.wolf SET "preyIds"=array_remove("preyIds",'00000000-0000-4000-8000-000000000002') WHERE id='702'`);
    await expectParity();
    await write('wolf', `UPDATE herd.wolf SET "hawkIds"='{801,802}' WHERE id='701'`);
    await expectParity();
    await write('wolf', `UPDATE herd.wolf SET name='Pack Z' WHERE id='702'`);
    await expectParity();
    expect((await changeLog()).filter((entry) => entry.source_table === 'wolf').map((entry) => entry.impact).sort()).toEqual([1, 4, 4]);
    await write('hawk', `UPDATE herd.hawk SET name='Hawk Uno' WHERE id='801'`);
    await expectParity();
    await write('wolf', `DELETE FROM herd.wolf WHERE id='702'`);
    await expectParity();
    await write('wolf', `INSERT INTO herd.wolf (id, name, "preyIds", "hawkIds") VALUES ('703','Pack C','{00000000-0000-4000-8000-000000000005}','{802}')`);
    await expectParity();
    expect((await flat('105')).hawk_names).toEqual(['Hawk Two']);
  });

  it('elephant and hornet: lists and labels', async () => {
    await write('elephant', `UPDATE herd.elephant SET "eagleIds"='{101,102}' WHERE id='1001'`);
    await expectParity();
    await write('elephant', `UPDATE herd.elephant SET "callSign"='Trunk' WHERE id='1001'`);
    await expectParity();
    expect((await flat('105')).elephant_call_signs).toEqual(['Trunk']);
    await write('hornet', `UPDATE zoo.hornet_main SET trumpet='Buzz' WHERE id='1101'`);
    await expectParity();
    expect((await flat('101')).hornet_trumpets).toEqual(['Buzz']);
  });

  it('policy and score: a deleted row still finds its eagle', async () => {
    await write('eaglePolicy', `INSERT INTO herd."eaglePolicy" (id, "eagleId") VALUES ('pol2','103')`);
    await write('eagleScore', `INSERT INTO herd."eagleScore" (id, "eagleId", "campaignId") VALUES ('s2','102',3)`);
    await expectParity();
    expect((await flat('102')).campaign_ids).toEqual([3, 7]);
    await write('eaglePolicy', `DELETE FROM herd."eaglePolicy" WHERE id='pol1'`);
    await write('eagleScore', `DELETE FROM herd."eagleScore" WHERE id='s1'`);
    await expectParity();
    expect((await flat('101')).has_policy).toBe(false);
  });

  it('preset and mooseEssence: change-log rows without a flat change', async () => {
    await clearLog();
    await write('preset', `UPDATE herd.preset SET "foxIds"='{301,302}' WHERE id='p1'`);
    await pool.query(`UPDATE herd."mooseEssence" SET name='Basalt' WHERE id='ess1'`); // no twin: no monitor row
    await settle();
    const log = await changeLog();
    expect(log.some((entry) => entry.kind === 2 && entry.keys[0] === 'preset:p1')).toBe(true);
    expect(log.some((entry) => entry.impact === 2)).toBe(true);
  });

  it('reads a monitor row that commits after a later one', async () => {
    const slow = await pool.connect();
    try {
      await slow.query('BEGIN');
      await slow.query(`UPDATE herd.eagle SET clan='late' WHERE id='103'`);
      await slow.query(`INSERT INTO herd.eagle_monitor ("rowId", op) VALUES ('103','U')`);
      await write('eagle', `UPDATE herd.eagle SET clan='early' WHERE id='105'`);
      await new Promise((resolve) => setTimeout(resolve, 1200)); // well past the gap grace: the writer is still open
      expect((await flat('105')).clan).toBe('early');
      await bump(slow, 'eagle');
      await slow.query('COMMIT');
    } finally {
      slow.release();
    }
    await expectParity();
    expect((await flat('103')).clan).toBe('late');
  });
});
