// Board kit test. Renders the kit with names.herd.json, applies the 14 migrations to a fresh local PostgreSQL 14 the
// way Hasura does (each up.sql as one transaction, in version order), then writes the source tables through
// Sequelize and compares the Board's flat rows with a full recomputation after every step.
//
//   npm test          (Docker must be running; the image postgis/postgis:14-3.4 must already be local)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import knex from 'knex';
import pg from 'pg';
import { DataTypes, Sequelize, Transaction } from 'sequelize';
import { connection, down as removeDatabase, up as startDatabase } from './database.mjs';

const kitFolder = fileURLToPath(new URL('../board-kit/', import.meta.url));
const INLINE_LIMIT = 200;

let admin;
let sequelize;
let rendered;
let models;
const migrationTimings = [];

// ---------------------------------------------------------------------------------------------------- database access

async function applyMigrations(direction) {
  const folders = readdirSync(join(rendered, 'migrations')).sort();
  if (direction === 'down') folders.reverse();
  for (const folder of folders) {
    const sqlText = readFileSync(join(rendered, 'migrations', folder, direction + '.sql'), 'utf8');
    const startedAt = performance.now();
    await admin.query('BEGIN');
    try {
      await admin.query(sqlText);
      await admin.query('COMMIT');
    } catch (error) {
      await admin.query('ROLLBACK');
      throw new Error(`${folder}/${direction}.sql failed: ${error.message}`, { cause: error });
    }
    migrationTimings.push(`${direction} ${folder}: ${Math.round(performance.now() - startedAt)} ms`);
  }
  return folders.length;
}

async function rowsOf(sqlText, values) {
  const result = await admin.query(sqlText, values);
  return [result].flat().flatMap((one) => one.rows);
}

async function one(sqlText, values) {
  return (await rowsOf(sqlText, values))[0];
}

async function queueState() {
  return rowsOf(`SELECT queue_reason, count(*)::int AS queue_rows FROM board.eagle_sync_queue
                  GROUP BY queue_reason ORDER BY queue_reason`);
}

async function drainQueue() {
  let taken;
  do {
    taken = (await one('SELECT board.sync_queued_eagles(500) AS taken')).taken;
  } while (taken > 0);
}

async function flatRow(eagleId) {
  return one('SELECT * FROM board.eagle_row WHERE eagle_id = $1', [eagleId]);
}

// The check behind every step: after the queue is drained, the flat rows the triggers produced must be exactly the
// rows a full recomputation from the source tables produces.
async function assertFlatRowsAreCurrent(step) {
  await drainQueue();
  assert.deepEqual(await queueState(), [], `${step}: the queue is empty after the drain`);
  await admin.query(`DROP TABLE IF EXISTS flat_rows_before_rebuild;
                     CREATE TEMP TABLE flat_rows_before_rebuild AS
                     SELECT eagle_id, to_jsonb(board_row) - 'updated_at' AS data FROM board.eagle_row board_row`);
  await admin.query('CALL board.rebuild()');
  const differences = await rowsOf(
    `SELECT coalesce(from_triggers.eagle_id, rebuilt.eagle_id) AS eagle_id,
            from_triggers.data AS from_triggers, rebuilt.data AS rebuilt
       FROM flat_rows_before_rebuild from_triggers
       FULL JOIN (SELECT eagle_id, to_jsonb(board_row) - 'updated_at' AS data FROM board.eagle_row board_row) rebuilt
         USING (eagle_id)
      WHERE from_triggers.data IS DISTINCT FROM rebuilt.data
      ORDER BY 1 LIMIT 3`);
  assert.deepEqual(differences, [], `${step}: flat rows differ from a full recomputation`);
  const counts = await one(`SELECT (SELECT count(*)::int FROM herd.eagle) AS source_rows,
                                   (SELECT count(*)::int FROM board.eagle_row) AS flat_rows`);
  assert.equal(counts.flat_rows, counts.source_rows, `${step}: one flat row per eagle`);
}

// ------------------------------------------------------------------------------------------------------------ models

function defineModels() {
  const text = DataTypes.STRING;
  const textArray = DataTypes.ARRAY(DataTypes.STRING);
  const define = (name, schema, tableName, attributes, timestamps) =>
    sequelize.define(name, { id: { type: text, primaryKey: true }, ...attributes },
                     { schema, tableName, timestamps: timestamps !== false, createdAt: timestamps === 'both', updatedAt: timestamps !== false });
  return {
    Eagle: define('Eagle', 'herd', 'eagle', {
      featherCode: text, mooseId: text, foxId: text, otterId: text, groveRank: DataTypes.INTEGER, huntStatus: text,
      clan: text, remark: DataTypes.TEXT, isGrazing: DataTypes.BOOLEAN, isTimeCritical: DataTypes.BOOLEAN,
      elephantIds: DataTypes.JSONB, hornetIds: DataTypes.JSONB, attackableIds: textArray,
      pelt: DataTypes.JSONB, reducedEntity: DataTypes.JSONB }, 'both'),
    Moose: define('Moose', 'herd', 'moose', {
      meadow: text, biteCause: text, code: text, hasPartner: DataTypes.BOOLEAN, isPrevented: text, essenceId: text,
      location: DataTypes.GEOMETRY('POINT', 4326), pelt: DataTypes.JSONB }),
    MooseEssence: define('MooseEssence', 'herd', 'mooseEssence', { name: text }, false),
    Otter: define('Otter', 'herd', 'otter', { name: text }),
    Fox: define('Fox', 'herd', 'fox', { denId: text, name: text, number: text, owlCall: text, owlId: text, boarId: text }),
    Owl: define('Owl', 'herd', 'owl', { name: text, number: text }),
    Boar: define('Boar', 'herd', 'boar', { name: text, number: text }),
    Wolf: define('Wolf', 'herd', 'wolf', { name: text, preyIds: textArray, hawkIds: textArray }, 'both'),
    Hawk: define('Hawk', 'herd', 'hawk', { name: text }),
    Elephant: define('Elephant', 'herd', 'elephant', { callSign: text, eagleIds: textArray }),
    Hornet: define('Hornet', 'zoo', 'hornet_main', { kitRef: text, trumpet: text }),
    Preset: define('Preset', 'herd', 'preset', { name: text, foxIds: textArray, owlIds: textArray, boarIds: textArray }, false),
    EaglePolicy: define('EaglePolicy', 'herd', 'eaglePolicy', { eagleId: text }),
    EagleScore: define('EagleScore', 'herd', 'eagleScore', { eagleId: text, campaignId: DataTypes.INTEGER }, false),
    Badger: define('Badger', 'herd', 'badger', { ref: text, mooseId: text, pelt: DataTypes.JSONB }),
  };
}

const eagleId = (number) => 'e' + String(number).padStart(5, '0');
const point = (x, y) => ({ type: 'Point', coordinates: [x, y], crs: { type: 'name', properties: { name: 'EPSG:4326' } } });

function eagle(number, changes = {}) {
  return {
    id: eagleId(number), featherCode: 'feather-' + number, mooseId: 'm' + (number % 300), foxId: 'den-' + (number % 20),
    otterId: number % 3 === 0 ? null : 'o' + (number % 10), groveRank: number % 5, huntStatus: 'NOT', clan: 'meadow',
    remark: null, isGrazing: number % 2 === 0, isTimeCritical: number % 7 === 0, elephantIds: ['el' + (number % 7)],
    hornetIds: ['h' + (number % 15)], attackableIds: ['ref-' + (number % 25)], pelt: { number }, reducedEntity: {},
    ...changes,
  };
}

const range = (from, to) => Array.from({ length: to - from }, (_, index) => from + index);
const EAGLE_UPDATE_COLUMNS = ['featherCode', 'mooseId', 'foxId', 'otterId', 'groveRank', 'huntStatus', 'clan', 'remark',
                              'isGrazing', 'isTimeCritical', 'elephantIds', 'hornetIds', 'attackableIds', 'pelt', 'updatedAt'];

// ------------------------------------------------------------------------------------------------------------- setup

before(async () => {
  console.log('database: PostgreSQL ' + (await startDatabase()));
  rendered = mkdtempSync(join(tmpdir(), 'board-kit-test-'));
  console.log(execFileSync(process.execPath, [join(kitFolder, 'render.mjs'), join(kitFolder, 'names.herd.json'), rendered],
                           { encoding: 'utf8' }).trim().split('\n').at(-1));
  admin = new pg.Client(connection);
  admin.on('notice', () => {});
  await admin.connect();
  sequelize = new Sequelize({ ...connection, username: connection.user, dialect: 'postgres', logging: false,
                              pool: { max: 12 } });
  models = defineModels();
}, { timeout: 180_000 });

after(async () => {
  console.log(migrationTimings.join('\n'));
  await sequelize?.close();
  await admin?.end();
  if (rendered) rmSync(rendered, { recursive: true, force: true });
  if (!process.env.KEEP_TEST_DATABASE) removeDatabase();
});

// ------------------------------------------------------------------------------------------------------------- tests

test('install: check before, 14 migrations up, check after', async () => {
  const checkBefore = readFileSync(join(rendered, 'docs/board/checks/01-before-install.sql'), 'utf8');
  assert.deepEqual(await rowsOf(checkBefore), [], 'the check before the install returns no rows');

  assert.equal(await applyMigrations('up'), 14);

  const checkAfter = await admin.query(readFileSync(join(rendered, 'docs/board/checks/02-after-install.sql'), 'utf8'));
  assert.deepEqual(checkAfter[0].rows.filter((row) => !row.ok), [], 'every line of the check after the install is ok');
  assert.equal(checkAfter[0].rows.length, 2);
  assert.deepEqual(await rowsOf(checkBefore), [{ level: 'STOP', check_name: 'existing board schema', object: 'board',
                                                 problem: (await rowsOf(checkBefore))[0]?.problem }],
                   'after the install, the check before reports only the existing board schema');

  const fixture = await flatRow('101');
  assert.equal(fixture.fox_name, 'Den One');
  assert.equal(fixture.owl_call, 'Hoot');
  assert.equal(fixture.boar_name, 'Boar One');
  assert.equal(fixture.moose_meadow, 'North');
  assert.equal(fixture.moose_is_prevented, 'true');
  assert.deepEqual(fixture.wolf_ids, ['701']);
  assert.deepEqual(fixture.hawk_names, ['Hawk One']);
  assert.deepEqual(fixture.elephant_ids, ['1001']);
  assert.deepEqual(fixture.hornet_trumpets, ['Sting']);
  assert.equal(fixture.has_policy, true);
  assert.deepEqual((await flatRow('102')).campaign_ids, [7]);
  await assertFlatRowsAreCurrent('install');
});

test('bulkCreate below the inline limit is synced inside the source transaction', async () => {
  const logBefore = (await one('SELECT count(*)::int AS log_rows FROM board.change_log')).log_rows;
  await models.Eagle.bulkCreate(range(0, 150).map((number) => eagle(number)));
  assert.deepEqual(await queueState(), [], 'nothing is queued');
  const flat = await one(`SELECT count(*)::int AS flat_rows FROM board.eagle_row WHERE eagle_id LIKE 'e%'`);
  assert.equal(flat.flat_rows, 150, 'the flat rows exist at once');
  const logged = await one(`SELECT count(*)::int AS log_rows, count(DISTINCT transaction_id)::int AS transactions
                              FROM board.change_log WHERE kind = 0 AND eagle_id LIKE 'e%'`);
  assert.equal(logged.log_rows, 150, 'one change-log row per new eagle');
  assert.equal(logged.transactions, 1, 'all logged under the one source transaction');
  assert.ok((await one('SELECT count(*)::int AS log_rows FROM board.change_log')).log_rows >= logBefore + 150);
  await assertFlatRowsAreCurrent('small bulkCreate');
});

test('bulkCreate above the inline limit is queued and synced by the drain', async () => {
  await models.Eagle.bulkCreate(range(150, 1650).map((number) => eagle(number)));
  assert.deepEqual(await queueState(), [{ queue_reason: 'large_statement', queue_rows: 1500 }]);
  assert.equal(await flatRow(eagleId(1000)), undefined, 'no flat row before the drain');
  assert.equal((await one('SELECT board.sync_queued_eagles(500) AS taken')).taken, 500, 'one drain call takes its batch');
  await assertFlatRowsAreCurrent('large bulkCreate');
  assert.equal((await flatRow(eagleId(1000))).grove_rank, 0);
});

test('bulkCreate with updateOnDuplicate: existing rows change, new rows appear', async () => {
  const page = range(100, 220).map((number) => eagle(number, { clan: 'ambush', remark: 'upserted', foxId: 'den-1' }));
  page.push(...range(1650, 1700).map((number) => eagle(number, { clan: 'ambush' })));
  await models.Eagle.bulkCreate(page, { updateOnDuplicate: EAGLE_UPDATE_COLUMNS });
  assert.deepEqual(await queueState(), [], '170 rows: below the limit, synced at once');
  const changed = await flatRow(eagleId(100));
  assert.equal(changed.clan, 'ambush');
  assert.equal(changed.remark, 'upserted');
  assert.equal((await flatRow(eagleId(1699))).clan, 'ambush');
  const logged = await one(`SELECT operation, changed_fields FROM board.change_log
                             WHERE eagle_id = $1 ORDER BY sequence DESC LIMIT 1`, [eagleId(100)]);
  assert.deepEqual(logged.changed_fields, ['clan', 'remark'], 'the change log names the changed fields');
  await assertFlatRowsAreCurrent('updateOnDuplicate');
});

test('bulkCreate that changes nothing writes no flat row and no change-log row', async () => {
  const before = await one(`SELECT max(sequence) AS last_sequence, (SELECT max(updated_at) FROM board.eagle_row) AS last_write
                              FROM board.change_log`);
  await models.Eagle.bulkCreate(range(0, 50).map((number) => eagle(number, { id: eagleId(number) })), { ignoreDuplicates: true });
  await models.Eagle.bulkCreate(range(0, 50).map((number) => eagle(number)), { updateOnDuplicate: ['pelt', 'updatedAt'] });
  const afterWrites = await one(`SELECT max(sequence) AS last_sequence, (SELECT max(updated_at) FROM board.eagle_row) AS last_write,
                                        count(*) FILTER (WHERE sequence > $1 AND kind = 0 AND changed_fields IS NOT NULL)::int AS flat_changes
                                   FROM board.change_log`, [before.last_sequence]);
  assert.deepEqual(afterWrites.last_write, before.last_write, 'no flat row was rewritten');
  assert.equal(afterWrites.flat_changes, 0);
  await assertFlatRowsAreCurrent('no-op bulkCreate');
});

test('update, save, upsert, increment and destroy on the main table', async () => {
  await models.Eagle.update({ huntStatus: 'FULL' }, { where: { foxId: 'den-3' } });
  const instance = await models.Eagle.findByPk(eagleId(7));
  instance.remark = 'saved';
  await instance.save();
  await models.Eagle.upsert(eagle(8, { clan: 'single upsert' }));
  await models.Eagle.upsert(eagle(90001, { clan: 'new by upsert' }));
  await models.Eagle.increment('groveRank', { by: 10, where: { id: eagleId(9) } });
  await models.Eagle.destroy({ where: { id: range(20, 40).map(eagleId) } });

  assert.equal((await flatRow(eagleId(3))).hunt_status, 'FULL');
  assert.equal((await flatRow(eagleId(7))).remark, 'saved');
  assert.equal((await flatRow(eagleId(8))).clan, 'single upsert');
  assert.equal((await flatRow(eagleId(90001))).clan, 'new by upsert');
  assert.equal((await flatRow(eagleId(9))).grove_rank, 14);
  assert.equal(await flatRow(eagleId(25)), undefined, 'a destroyed eagle has no flat row');
  const deletion = await one(`SELECT operation FROM board.change_log WHERE eagle_id = $1 ORDER BY sequence DESC LIMIT 1`, [eagleId(25)]);
  assert.equal(deletion.operation, 'D');
  await assertFlatRowsAreCurrent('single-table writes');
});

test('bulk writes to every joined table reach the flat rows', async () => {
  const { Moose, MooseEssence, Otter, Fox, Owl, Boar, Wolf, Hawk, Elephant, Hornet, EaglePolicy, EagleScore, Badger } = models;
  await MooseEssence.bulkCreate([{ id: 'essence-a', name: 'Basalt' }]);
  await Moose.bulkCreate(range(0, 300).map((number) => ({
    id: 'm' + number, meadow: 'meadow-' + (number % 4), biteCause: 'cause', code: 'C-' + number, hasPartner: number % 2 === 0,
    isPrevented: number % 3 === 0 ? 'true' : 'false', essenceId: 'essence-a', location: point(34 + number / 1000, 32), pelt: { name: 'moose ' + number } })),
    { updateOnDuplicate: ['meadow', 'biteCause', 'code', 'hasPartner', 'isPrevented', 'essenceId', 'location', 'pelt', 'updatedAt'] });
  await Otter.bulkCreate(range(0, 10).map((number) => ({ id: 'o' + number, name: 'otter ' + number })));
  await Owl.bulkCreate(range(0, 5).map((number) => ({ id: 'owl-' + number, name: 'owl ' + number, number: 'O' + number })));
  await Boar.bulkCreate(range(0, 5).map((number) => ({ id: 'boar-' + number, name: 'boar ' + number, number: 'B' + number })));
  await Fox.bulkCreate(range(0, 20).map((number) => ({ id: 'fox-' + number, denId: 'den-' + number, name: 'fox ' + number,
    number: 'F' + number, owlCall: 'call ' + number, owlId: 'owl-' + (number % 5), boarId: 'boar-' + (number % 5) })));
  await Hawk.bulkCreate(range(0, 6).map((number) => ({ id: 'hawk-' + number, name: 'hawk ' + number })));
  await Wolf.bulkCreate(range(0, 30).map((number) => ({ id: 'wolf-' + number, name: 'wolf ' + number,
    preyIds: range(number * 40, number * 40 + 60).map((prey) => 'feather-' + prey), hawkIds: ['hawk-' + (number % 6)] })));
  await Elephant.bulkCreate(range(0, 7).map((number) => ({ id: 'el' + number, callSign: 'tusk ' + number,
    eagleIds: range(number * 10, number * 10 + 15).map(eagleId) })));
  await Hornet.bulkCreate(range(0, 15).map((number) => ({ id: 'h' + number, kitRef: 'kit-' + number, trumpet: 'sting ' + number })));
  await EaglePolicy.bulkCreate(range(0, 400).map((number) => ({ id: 'policy-' + number, eagleId: eagleId(number) })));
  await EagleScore.bulkCreate(range(0, 400).flatMap((number) => [
    { id: 'score-a-' + number, eagleId: eagleId(number), campaignId: 3 }, { id: 'score-b-' + number, eagleId: eagleId(number), campaignId: 1 }]));
  await Badger.bulkCreate(range(0, 25).map((number) => ({ id: 'badger-' + number, ref: 'ref-' + number, mooseId: 'm1', pelt: { part: 'p' + number } })));

  await drainQueue();
  const flat = await flatRow(eagleId(45));
  assert.equal(flat.moose_exists, true);
  assert.equal(flat.moose_meadow, 'meadow-1');
  assert.equal(flat.moose_is_prevented, 'true');
  assert.equal(flat.moose_has_partner, false);
  assert.equal(flat.moose_code, 'C-45');
  assert.ok(flat.moose_location, 'the location is copied');
  assert.equal(flat.otter_id, null);
  assert.equal(flat.fox_id, 'fox-5');
  assert.equal(flat.fox_name, 'fox 5');
  assert.equal(flat.owl_call, 'call 5');
  assert.equal(flat.fox_owl_id, 'owl-0');
  assert.equal(flat.boar_name, 'boar 0');
  assert.deepEqual(flat.wolf_ids, ['wolf-0', 'wolf-1']);
  assert.deepEqual(flat.wolf_names, ['wolf 0', 'wolf 1']);
  assert.deepEqual(flat.hawk_names, ['hawk 0', 'hawk 1']);
  assert.deepEqual(flat.elephant_ids, ['el4']);
  assert.deepEqual(flat.elephant_call_signs, ['tusk 3']);
  assert.deepEqual(flat.hornet_trumpets, ['sting 0']);
  assert.equal(flat.has_policy, true);
  assert.deepEqual(flat.campaign_ids, [1, 3]);
  assert.equal((await flatRow(eagleId(46))).otter_name, 'otter 6');
  await assertFlatRowsAreCurrent('joined tables created');

  await Moose.bulkCreate(range(0, 300).map((number) => ({ id: 'm' + number, meadow: 'moved', isPrevented: 'false', location: point(35, 31) })),
                         { updateOnDuplicate: ['meadow', 'isPrevented', 'location', 'updatedAt'] });
  await Fox.update({ name: 'renamed fox', owlCall: 'new call', boarId: 'boar-4' }, { where: { id: 'fox-5' } });
  await Boar.update({ name: 'renamed boar' }, { where: { id: 'boar-4' } });
  await Otter.update({ name: 'renamed otter' }, { where: { id: 'o6' } });
  await Wolf.bulkCreate([{ id: 'wolf-0', name: 'renamed wolf', preyIds: ['feather-45'], hawkIds: ['hawk-5'] }],
                        { updateOnDuplicate: ['name', 'preyIds', 'hawkIds', 'updatedAt'] });
  await Hawk.update({ name: 'renamed hawk' }, { where: { id: 'hawk-5' } });
  await Elephant.update({ callSign: 'renamed tusk', eagleIds: [eagleId(45)] }, { where: { id: 'el3' } });
  await Hornet.update({ trumpet: 'renamed sting' }, { where: { id: 'h0' } });
  await EaglePolicy.destroy({ where: { eagleId: eagleId(45) } });
  await EagleScore.destroy({ where: { campaignId: 1 } });
  await MooseEssence.update({ name: 'Slate' }, { where: { id: 'essence-a' } });
  await Badger.update({ pelt: { part: 'changed' } }, { where: { ref: 'ref-20' } });

  await drainQueue();
  const changed = await flatRow(eagleId(45));
  assert.equal(changed.moose_meadow, 'moved');
  assert.equal(changed.moose_is_prevented, 'false');
  assert.equal(changed.fox_name, 'renamed fox');
  assert.equal(changed.owl_call, 'new call');
  assert.equal(changed.boar_name, 'renamed boar');
  assert.deepEqual(changed.wolf_names, ['renamed wolf', 'wolf 1']);
  assert.deepEqual(changed.hawk_names, ['hawk 1', 'renamed hawk']);
  assert.deepEqual(changed.elephant_ids, ['el3', 'el4']);
  assert.deepEqual(changed.elephant_call_signs, ['renamed tusk']);
  assert.deepEqual(changed.hornet_trumpets, ['renamed sting']);
  assert.equal(changed.has_policy, false);
  assert.deepEqual(changed.campaign_ids, [3]);
  assert.deepEqual((await flatRow(eagleId(10))).wolf_ids, [], 'an eagle removed from a wolf loses it');
  assert.deepEqual((await flatRow(eagleId(30 + 10))).elephant_ids, ['el4'], 'an eagle removed from an elephant loses it');
  assert.equal((await flatRow(eagleId(46))).otter_name, 'renamed otter');
  await assertFlatRowsAreCurrent('joined tables changed');

  await Moose.destroy({ where: { id: ['m45'] } });
  await Fox.destroy({ where: { id: 'fox-5' } });
  await Wolf.destroy({ where: { id: 'wolf-1' } });
  await drainQueue();
  const orphaned = await flatRow(eagleId(45));
  assert.equal(orphaned.moose_exists, false);
  assert.equal(orphaned.fox_id, null);
  assert.deepEqual(orphaned.wolf_ids, ['wolf-0']);
  await assertFlatRowsAreCurrent('joined rows destroyed');
});

test('preset and name changes are written to the change log', async () => {
  const lastSequence = (await one('SELECT max(sequence) AS last_sequence FROM board.change_log')).last_sequence;
  await models.Preset.bulkCreate([{ id: 'preset-a', name: 'A', foxIds: ['fox-1'], owlIds: [], boarIds: [] }]);
  await models.Preset.update({ foxIds: ['fox-2'] }, { where: { id: 'preset-a' } });
  await models.Wolf.update({ name: 'another wolf name' }, { where: { id: 'wolf-2' } });
  await models.Boar.update({ name: 'another boar name' }, { where: { id: 'boar-1' } });
  const kinds = await rowsOf(`SELECT kind, count(*)::int AS log_rows FROM board.change_log
                               WHERE sequence > $1 AND kind <> 0 GROUP BY kind ORDER BY kind`, [lastSequence]);
  assert.ok(kinds.find((row) => row.kind === 1)?.log_rows >= 2, 'preset changes: ' + JSON.stringify(kinds));
  assert.ok(kinds.find((row) => row.kind === 2)?.log_rows >= 2, 'name and option changes: ' + JSON.stringify(kinds));
  await assertFlatRowsAreCurrent('notifications');
});

test('several bulk writes in one Sequelize transaction: commit and rollback', async () => {
  await sequelize.transaction(async (transaction) => {
    await models.Eagle.bulkCreate(range(2000, 2100).map((number) => eagle(number)), { transaction });
    await models.Moose.bulkCreate(range(0, 50).map((number) => ({ id: 'm' + number, meadow: 'in transaction' })),
                                  { updateOnDuplicate: ['meadow', 'updatedAt'], transaction });
    await models.Eagle.bulkCreate(range(2000, 2100).map((number) => eagle(number, { clan: 'second write' })),
                                  { updateOnDuplicate: EAGLE_UPDATE_COLUMNS, transaction });
  });
  assert.equal((await flatRow(eagleId(2050))).clan, 'second write');
  await assertFlatRowsAreCurrent('committed transaction');

  const before = await one(`SELECT (SELECT count(*)::int FROM board.change_log) AS log_rows,
                                   (SELECT md5(string_agg(board_row::text, '' ORDER BY eagle_id)) FROM board.eagle_row board_row) AS flat_rows,
                                   (SELECT count(*)::int FROM board.eagle_sync_queue) AS queue_rows`);
  await assert.rejects(sequelize.transaction(async (transaction) => {
    await models.Eagle.bulkCreate(range(3000, 3600).map((number) => eagle(number)), { transaction });
    await models.Eagle.update({ clan: 'never committed' }, { where: { foxId: 'den-2' }, transaction });
    throw new Error('rolled back on purpose');
  }), /rolled back on purpose/);
  const afterRollback = await one(`SELECT (SELECT count(*)::int FROM board.change_log) AS log_rows,
                                   (SELECT md5(string_agg(board_row::text, '' ORDER BY eagle_id)) FROM board.eagle_row board_row) AS flat_rows,
                                   (SELECT count(*)::int FROM board.eagle_sync_queue) AS queue_rows`);
  assert.deepEqual(afterRollback, before, 'a rolled-back source transaction leaves nothing in the Board');
});

test('a source transaction above READ COMMITTED still commits; its eagles are queued', async () => {
  for (const isolationLevel of [Transaction.ISOLATION_LEVELS.REPEATABLE_READ, Transaction.ISOLATION_LEVELS.SERIALIZABLE]) {
    await sequelize.transaction({ isolationLevel }, async (transaction) => {
      await models.Eagle.update({ clan: 'from ' + isolationLevel }, { where: { id: range(0, 10).map(eagleId) }, transaction });
    });
    assert.deepEqual(await queueState(), [{ queue_reason: 'sync_failed', queue_rows: 10 }], isolationLevel);
    await drainQueue();
    assert.equal((await flatRow(eagleId(5))).clan, 'from ' + isolationLevel);
  }
  await assertFlatRowsAreCurrent('isolation levels');
});

test('concurrent bulk writes from 10 connections with the drain running', async () => {
  let isWriting = true;
  const drainPool = new pg.Pool({ ...connection, max: 2 });
  drainPool.on('error', () => {});
  const drains = range(0, 2).map(async () => {
    let calls = 0;
    while (isWriting) {
      await drainPool.query('SELECT board.sync_queued_eagles(500)');
      calls++;
    }
    return calls;
  });
  const writer = async (worker) => {
    for (let round = 0; round < 25; round++) {
      const start = (worker * 37 + round * 53) % 1500;
      const pageSize = round % 5 === 0 ? 400 : 60;
      await models.Eagle.bulkCreate(range(start, start + pageSize).map((number) => eagle(number, { remark: `w${worker} r${round}` })),
                                    { updateOnDuplicate: EAGLE_UPDATE_COLUMNS });
      if (worker % 3 === 0) {
        const mooseStart = (worker * 11 + round * 7) % 280;
        await models.Moose.bulkCreate(range(mooseStart, mooseStart + 20).map((number) => ({ id: 'm' + number, meadow: `w${worker} r${round}` })),
                                      { updateOnDuplicate: ['meadow', 'updatedAt'] });
      }
      if (worker % 3 === 1) await models.Fox.update({ name: `fox w${worker} r${round}` }, { where: { id: 'fox-' + ((worker + round) % 20) } });
      if (worker % 3 === 2) await models.Wolf.update({ name: `wolf w${worker} r${round}` }, { where: { id: 'wolf-' + ((worker + round) % 30) } });
    }
  };
  try {
    await Promise.all(range(0, 10).map(writer));
  } finally {
    isWriting = false;
  }
  const drainCalls = await Promise.all(drains);
  await drainPool.end();
  const reasons = await rowsOf(`SELECT DISTINCT queue_reason FROM board.eagle_sync_queue ORDER BY 1`);
  console.log(`concurrent step: ${drainCalls.reduce((sum, calls) => sum + calls, 0)} drain calls; reasons still queued: ${JSON.stringify(reasons.map((row) => row.queue_reason))}`);
  await assertFlatRowsAreCurrent('concurrent writes');
}, { timeout: 300_000 });

test('the maintenance timer of the kit drains the queue and stops', async () => {
    const timerFile = new URL('./rendered/replicator/board-maintenance.ts', import.meta.url);
  mkdirSync(new URL('.', timerFile), { recursive: true });
  copyFileSync(join(rendered, 'replicator', 'board-maintenance.ts'), timerFile);
  const { startBoardMaintenance } = await import(timerFile.href);
  const database = knex({ client: 'pg', connection, pool: { min: 0, max: 2 } });
  const errors = [];
  const queueStates = [];
  await models.Eagle.bulkCreate(range(4000, 5200).map((number) => eagle(number)));
  assert.deepEqual(await queueState(), [{ queue_reason: 'large_statement', queue_rows: 1200 }]);
  const stop = startBoardMaintenance(
    database,
    (message, error) => errors.push(message + ': ' + error),
    (queueState) => queueStates.push(queueState),
  );
  try {
    const waitForEmptyQueue = async (limitMs) => {
      const deadline = Date.now() + limitMs;
      while ((await queueState()).length > 0) {
        assert.ok(Date.now() < deadline, 'the timer did not drain the queue in time');
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    };
    await waitForEmptyQueue(10_000);
    await models.Eagle.bulkCreate(range(5200, 5500).map((number) => eagle(number)));
    await waitForEmptyQueue(12_000);
  } finally {
    stop();
    await database.destroy();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(queueStates.at(-1), { queuedRows: 0, failedRows: 0, oldestWaitingSeconds: null });
  await assertFlatRowsAreCurrent('maintenance timer');
}, { timeout: 60_000 });

test('change-log cleanup deletes only expired rows, in batches', async () => {
  const total = (await one('SELECT count(*)::int AS log_rows FROM board.change_log')).log_rows;
  assert.equal(Number((await one('SELECT board.delete_expired_change_log_rows(10000) AS deleted')).deleted), 0, 'nothing is a day old');
  await admin.query(`UPDATE board.change_log SET changed_at = changed_at - interval '2 days' WHERE sequence % 2 = 0`);
  const expired = (await one(`SELECT count(*)::int AS log_rows FROM board.change_log WHERE changed_at < now() - interval '1 day'`)).log_rows;
  assert.equal(Number((await one('SELECT board.delete_expired_change_log_rows(1000) AS deleted')).deleted), 1000, 'one batch');
  let deleted = 1000;
  for (let batch = 1; batch > 0; deleted += batch) {
    batch = Number((await one('SELECT board.delete_expired_change_log_rows(10000) AS deleted')).deleted);
  }
  assert.equal(deleted, expired);
  assert.equal((await one('SELECT count(*)::int AS log_rows FROM board.change_log')).log_rows, total - expired);
});

test('OBSERVATION: TRUNCATE of a source table does not reach the Board', async () => {
  await models.EaglePolicy.destroy({ truncate: true });
  const stale = (await one('SELECT count(*)::int AS flat_rows FROM board.eagle_row WHERE has_policy')).flat_rows;
  console.log(`after TRUNCATE of herd."eaglePolicy": ${stale} flat rows still say has_policy = true, until a rebuild`);
  assert.ok(stale > 0, 'if this fails, TRUNCATE is now covered and this test must become a normal step');
  await admin.query('CALL board.rebuild()');
  assert.equal((await one('SELECT count(*)::int AS flat_rows FROM board.eagle_row WHERE has_policy')).flat_rows, 0);
});

test('remove: 14 migrations down leave nothing, source writes continue, and the install runs again', async () => {
  assert.equal(await applyMigrations('down'), 14);
  const left = await one(`SELECT to_regnamespace('board') AS board_schema,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'board%') AS board_triggers,
      (SELECT count(*)::int FROM pg_class WHERE relkind = 'i' AND obj_description(oid, 'pg_class') = 'board source index') AS board_source_indexes,
      (SELECT count(*)::int FROM pg_class WHERE relkind = 'i' AND relname LIKE 'board\\_%') AS indexes_named_board`);
  assert.deepEqual(left, { board_schema: null, board_triggers: 0, board_source_indexes: 0, indexes_named_board: 0 });

  await models.Eagle.bulkCreate(range(6000, 6300).map((number) => eagle(number)));
  await models.Eagle.destroy({ where: { id: range(0, 5).map(eagleId) } });

  const checkBefore = readFileSync(join(rendered, 'docs/board/checks/01-before-install.sql'), 'utf8');
  assert.deepEqual(await rowsOf(checkBefore), [], 'the check before the install returns no rows again');
  assert.equal(await applyMigrations('up'), 14);
  const checkAfter = await admin.query(readFileSync(join(rendered, 'docs/board/checks/02-after-install.sql'), 'utf8'));
  assert.deepEqual(checkAfter[0].rows.filter((row) => !row.ok), []);
  assert.ok(await flatRow(eagleId(6100)), 'an eagle written while the Board was removed is in the new build');
  assert.equal(await flatRow(eagleId(2)), undefined);
  await models.Eagle.bulkCreate(range(6300, 6400).map((number) => eagle(number)));
  await assertFlatRowsAreCurrent('second install');
}, { timeout: 120_000 });
