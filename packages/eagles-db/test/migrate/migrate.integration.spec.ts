import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../../src/migrate/migrate';
import {
  connectTestClient,
  copySqlDirectory,
  createTestDatabase,
  installSourceSchema,
  removeSqlDirectory,
} from '../fixtures/database-fixture';

const MIGRATIONS = [
  '0001-board-tables.sql',
  '0002-board-row-sync.sql',
  '0003-board-source-triggers.sql',
  '0004-board-maintenance.sql',
  '0005-board-initial-build.sql',
  '0006-board-row-indexes.sql',
  '0007-board-source-index.sql',
];
const LAST_MIGRATION = '0007-board-source-index.sql';
const PROBE = '0008-probe.sql';
const PROBE_SQL = 'CREATE TABLE board.migration_probe (id int PRIMARY KEY);';
const RECORDED_SQL =
  'SELECT json_agg(migration ORDER BY name)::text AS value FROM board.schema_migration migration';

let client: Client;
let database: Knex;
let secondDatabase: Knex;
let sqlDirectory: string;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await client.query<{ value: TValue }>(sql)).rows[0].value;

const fetchRecordedNames = async (): Promise<string[]> =>
  (await client.query<{ name: string }>('SELECT name FROM board.schema_migration ORDER BY name')).rows.map(
    (row) => row.name,
  );

const writeProbe = (sql: string): void => writeFileSync(join(sqlDirectory, 'migrations', PROBE), sql);

describe('migrateDatabase', () => {
  beforeAll(async () => {
    client = await connectTestClient();
    database = createTestDatabase();
    secondDatabase = createTestDatabase();
  });

  afterAll(async () => {
    await client.end();
    await database.destroy();
    await secondDatabase.destroy();
  });

  beforeEach(async () => {
    await installSourceSchema(client);
    sqlDirectory = copySqlDirectory();
  });

  afterEach(() => {
    removeSqlDirectory(sqlDirectory);
  });

  it('installs the board into a database that holds only the source tables', async () => {
    const result = await migrateDatabase(database, sqlDirectory);

    expect(result).toEqual({ appliedMigrations: MIGRATIONS, schemaVersion: LAST_MIGRATION });
    expect(await fetchRecordedNames()).toEqual(MIGRATIONS);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM pg_trigger WHERE tgname LIKE 'board\\_%' AND NOT tgisinternal`,
      ),
    ).toBe(57);
    expect(
      await fetchValue(`SELECT to_regprocedure('board.sync_queued_eagles(integer)') IS NOT NULL AS value`),
    ).toBe(true);
    expect(await fetchValue(`SELECT to_regclass('board.health') IS NOT NULL AS value`)).toBe(true);
  });

  it('creates the board index on the eagle table and marks it as its own', async () => {
    await migrateDatabase(database, sqlDirectory);

    expect(
      await fetchValue(
        `SELECT obj_description('herd.eagle_elephant_ids_gin'::regclass, 'pg_class') AS value`,
      ),
    ).toBe('board install: 14-board-source-indexes.sql');
    expect(
      await fetchValue(`SELECT indexdef AS value FROM pg_indexes WHERE indexname = 'eagle_elephant_ids_gin'`),
    ).toBe('CREATE INDEX eagle_elephant_ids_gin ON herd.eagle USING gin ("elephantIds")');
  });

  it('uses an equivalent index the source already has and creates none of its own', async () => {
    await client.query('CREATE INDEX source_elephant_gin ON herd.eagle USING gin ("elephantIds")');
    await migrateDatabase(database, sqlDirectory);

    expect(await fetchValue(`SELECT to_regclass('herd.eagle_elephant_ids_gin') IS NULL AS value`)).toBe(true);
    expect(
      await fetchValue(
        `SELECT obj_description('herd.source_elephant_gin'::regclass, 'pg_class') IS NULL AS value`,
      ),
    ).toBe(true);
  });

  it('refuses an index of its name that the board did not create', async () => {
    await client.query('CREATE INDEX eagle_elephant_ids_gin ON herd.eagle USING gin ("elephantIds")');

    await expect(migrateDatabase(database, sqlDirectory)).rejects.toThrow('was not created by the board');
  });

  it('changes nothing when it runs again', async () => {
    await migrateDatabase(database, sqlDirectory);

    const recordedBefore = await fetchValue(RECORDED_SQL);
    const result = await migrateDatabase(database, sqlDirectory);

    expect(result.appliedMigrations).toEqual([]);
    expect(await fetchValue(RECORDED_SQL)).toBe(recordedBefore);
  });

  it('applies only a migration that was added', async () => {
    await migrateDatabase(database, sqlDirectory);
    writeProbe(PROBE_SQL);

    const result = await migrateDatabase(database, sqlDirectory);

    expect(result).toEqual({ appliedMigrations: [PROBE], schemaVersion: PROBE });
    expect(await fetchValue(`SELECT to_regclass('board.migration_probe') IS NOT NULL AS value`)).toBe(true);
  });

  it('refuses a database that holds a migration this build does not have', async () => {
    await migrateDatabase(database, sqlDirectory);
    await client.query(
      `INSERT INTO board.schema_migration (name, batch, migration_time) VALUES ('0008-newer.sql', 2, now())`,
    );

    await expect(migrateDatabase(database, sqlDirectory)).rejects.toThrow('0008-newer.sql');
  });

  it('rolls a failed migration back, records nothing of it and can run again', async () => {
    await migrateDatabase(database, sqlDirectory);
    writeProbe(`${PROBE_SQL} SELECT 1 / 0;`);

    await expect(migrateDatabase(database, sqlDirectory)).rejects.toThrow('division by zero');
    expect(await fetchValue(`SELECT to_regclass('board.migration_probe') IS NULL AS value`)).toBe(true);
    expect(await fetchRecordedNames()).toEqual(MIGRATIONS);

    writeProbe(PROBE_SQL);

    expect((await migrateDatabase(secondDatabase, sqlDirectory)).appliedMigrations).toEqual([PROBE]);
  });

  it('runs after a runner was stopped while it held the lock of the Knex migrator', async () => {
    await migrateDatabase(database, sqlDirectory);
    await client.query('UPDATE board.schema_migration_lock SET is_locked = 1');
    writeProbe(PROBE_SQL);

    expect((await migrateDatabase(database, sqlDirectory)).appliedMigrations).toEqual([PROBE]);
  });

  it('applies every migration once when two runners start together', async () => {
    const results = await Promise.all([
      migrateDatabase(database, sqlDirectory),
      migrateDatabase(secondDatabase, sqlDirectory),
    ]);

    expect(results.map((result) => result.appliedMigrations.length).sort()).toEqual([0, 7]);
    expect(await fetchRecordedNames()).toEqual(MIGRATIONS);
  });
});
