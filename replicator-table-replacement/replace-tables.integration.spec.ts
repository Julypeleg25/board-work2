import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadMigrationsConfig, type MigrationConfig, type MigrationState } from '@herd/sql-migrations';
import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BoardMigrations } from '../packages/board-db/src/database/migrations/board-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../packages/board-db/src/database/migrations/board-migrations.constants';
import { TEST_BOARD_DB_CONFIG } from '../packages/board-db/test/fixtures/board-db-config';
import { createTestPool, loadSeededSource } from '../packages/board-db/test/fixtures/source-database';

// The function is the replicator's, not the board's. The test uses the board's test database and migrations so that a
// whole replacement can run with the board installed: the tables are replaced, then the release that raises the times
// applied puts the board back.
const REPLACE_TABLES_SQL = readFileSync(join(__dirname, 'replace_tables.sql'), 'utf8');

const MIGRATIONS = loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION).map(({ name }) => name);
const MIGRATIONS_APPLIED_AGAIN = [
  '1796256000004_board_source_indexes',
  '1796256000012_board_source_triggers',
];

const configWith = (state: MigrationState, timesApplied: number): MigrationConfig[] =>
  MIGRATIONS.map((name) => ({
    name,
    state,
    timesApplied: MIGRATIONS_APPLIED_AGAIN.includes(name) ? timesApplied : 1,
  }));

let pool: Knex;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const migrate = (migrationsConfig: MigrationConfig[]): Promise<void> =>
  new BoardMigrations([{ reality: 'opr', pool }], migrationsConfig, TEST_BOARD_DB_CONFIG).onModuleInit();

const fillSideFoxTable = (): Promise<unknown> =>
  pool.raw(
    `CREATE TABLE herd_side.fox (LIKE herd.fox INCLUDING ALL);
     INSERT INTO herd_side.fox SELECT * FROM herd.fox;
     UPDATE herd_side.fox SET name = 'name from the side'`,
  );

const replaceFoxTable = (removeOldBackupTables = false): Promise<unknown> =>
  pool.raw(
    `SELECT replications.replace_tables(ARRAY['fox'], 'herd_side', 'herd', 'herd_backup', ${removeOldBackupTables})`,
  );

const countFoxesNamed = (table: string, name: string): Promise<number> =>
  fetchValue(`SELECT count(*)::int AS value FROM ${table} WHERE name = '${name}'`);

const countBoardTriggersOn = (table: string): Promise<number> =>
  fetchValue(
    `SELECT count(*)::int AS value FROM pg_trigger
      WHERE NOT tgisinternal AND tgrelid = '${table}'::regclass
        AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'))`,
  );

describe('replications.replace_tables', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(async () => {
    await loadSeededSource(pool);
    await pool.raw(
      `DROP SCHEMA IF EXISTS herd_side CASCADE; DROP SCHEMA IF EXISTS herd_backup CASCADE;
       DROP SCHEMA IF EXISTS replications CASCADE;
       CREATE SCHEMA herd_side;
       DO $$ BEGIN
         IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replace_tables_test_reader') THEN
           CREATE ROLE replace_tables_test_reader;
         END IF;
       END $$;`,
    );
    await pool.raw(REPLACE_TABLES_SQL);
  });

  it('puts the side table in the place of the live table and keeps the old one as the backup', async () => {
    const foxCount = await fetchValue<number>('SELECT count(*)::int AS value FROM herd.fox');
    await fillSideFoxTable();

    await replaceFoxTable();

    expect(await countFoxesNamed('herd.fox', 'name from the side')).toBe(foxCount);
    expect(await countFoxesNamed('herd_backup.fox', 'name from the side')).toBe(0);
    expect(await fetchValue('SELECT count(*)::int AS value FROM herd_backup.fox')).toBe(foxCount);
    expect(await fetchValue(`SELECT to_regclass('herd_side.fox') IS NULL AS value`)).toBe(true);
  });

  it('gives the new table the grants of the old one', async () => {
    await pool.raw('GRANT SELECT, UPDATE ON herd.fox TO replace_tables_test_reader');
    await fillSideFoxTable();

    await replaceFoxTable();

    expect(
      await fetchValue(
        `SELECT has_table_privilege('replace_tables_test_reader', 'herd.fox', 'SELECT')
            AND has_table_privilege('replace_tables_test_reader', 'herd.fox', 'UPDATE') AS value`,
      ),
    ).toBe(true);
  });

  it('points a view of the old table at the new one, and keeps the grants of the view', async () => {
    await pool.raw(
      `CREATE VIEW herd.fox_names AS SELECT id, name FROM herd.fox;
       GRANT SELECT ON herd.fox_names TO replace_tables_test_reader`,
    );
    await fillSideFoxTable();

    await replaceFoxTable();

    expect(await countFoxesNamed('herd.fox_names', 'name from the side')).toBeGreaterThan(0);
    expect(
      await fetchValue(
        `SELECT has_table_privilege('replace_tables_test_reader', 'herd.fox_names', 'SELECT') AS value`,
      ),
    ).toBe(true);
  });

  it('points a foreign key of another table at the new one, not validated', async () => {
    await pool.raw('CREATE TABLE herd.fox_note (fox_id varchar(255) REFERENCES herd.fox (id))');
    await fillSideFoxTable();

    await replaceFoxTable();

    expect(
      await fetchValue(
        `SELECT confrelid = 'herd.fox'::regclass AND NOT convalidated AS value
           FROM pg_constraint WHERE conrelid = 'herd.fox_note'::regclass AND contype = 'f'`,
      ),
    ).toBe(true);
  });

  it('replaces the sync and monitor tables of a table when they are on the side', async () => {
    await pool.raw('CREATE TABLE herd_side.fox_sync (LIKE herd.fox_sync INCLUDING ALL)');
    const sideSyncTable = await fetchValue(`SELECT 'herd_side.fox_sync'::regclass::oid::int AS value`);
    await fillSideFoxTable();

    await replaceFoxTable();

    expect(await fetchValue(`SELECT 'herd.fox_sync'::regclass::oid::int AS value`)).toBe(sideSyncTable);
    expect(await fetchValue(`SELECT to_regclass('herd_backup.fox_sync') IS NOT NULL AS value`)).toBe(true);
  });

  it('fails and changes nothing when a table is not on the side', async () => {
    await expect(replaceFoxTable()).rejects.toThrow(
      /Nothing was replaced: schema herd_side does not hold the tables/,
    );

    expect(await fetchValue(`SELECT to_regclass('herd_backup.fox') IS NULL AS value`)).toBe(true);
  });

  it('fails when a backup exists, unless it is told to remove old backups', async () => {
    await fillSideFoxTable();
    await replaceFoxTable();
    await fillSideFoxTable();

    await expect(replaceFoxTable()).rejects.toThrow(/already holds backups of the tables/);
    await replaceFoxTable(true);

    expect(await fetchValue(`SELECT to_regclass('herd_side.fox') IS NULL AS value`)).toBe(true);
  });

  it('leaves the board without its triggers on the new table, and none on the backup', async () => {
    await migrate(configWith('up', 1));
    await fillSideFoxTable();

    await replaceFoxTable();

    expect(await countBoardTriggersOn('herd.fox')).toBe(0);
    expect(await countBoardTriggersOn('herd_backup.fox')).toBe(0);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.missing_source_triggers()')).toBe(3);
  });

  it('is followed by the release that raises the times applied: the board has its triggers and the new data', async () => {
    await migrate(configWith('up', 1));
    await fillSideFoxTable();
    await replaceFoxTable();

    await migrate(configWith('up', 2));

    expect(await fetchValue('SELECT count(*)::int AS value FROM board.missing_source_triggers()')).toBe(0);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.missing_source_indexes()')).toBe(0);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM board.eagle_row
          WHERE fox_id IS NOT NULL AND fox_name <> 'name from the side'`,
      ),
    ).toBe(0);
  });

  it('lets every board migration be reverted afterwards, with the old table still in the backup', async () => {
    await migrate(configWith('up', 1));
    await fillSideFoxTable();
    await replaceFoxTable();

    await migrate(configWith('down', 1));

    expect(await fetchValue(`SELECT to_regnamespace('board') IS NULL AS value`)).toBe(true);
  });
});
