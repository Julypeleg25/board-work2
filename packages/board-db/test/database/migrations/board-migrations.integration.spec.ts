import { loadMigrationsConfig, type MigrationConfig, type MigrationState } from '@herd/sql-migrations';
import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BoardMigrations } from '../../../src/database/migrations/board-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../../../src/database/migrations/board-migrations.constants';
import { TEST_BOARD_DB_CONFIG } from '../../fixtures/board-db-config';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

const MIGRATIONS = loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION).map(({ name }) => name);

const FINISH_BUILD = '1796256000013_board_finish_build';
const TABLES = '1796256000001_board_tables';
const ENTITY_TRIGGER_FUNCTIONS = '1796256000008_board_entity_trigger_functions';
const SOURCE_INDEXES = '1796256000004_board_source_indexes';
const SOURCE_TRIGGERS = '1796256000012_board_source_triggers';

const configWith = (states: Record<string, MigrationState> = {}, timesApplied = 1): MigrationConfig[] =>
  MIGRATIONS.map((name) => ({
    name,
    state: states[name] ?? 'up',
    timesApplied: name === SOURCE_INDEXES || name === SOURCE_TRIGGERS ? timesApplied : 1,
  }));

// What a release does after the source tables were replaced: it raises the times applied of the two migrations
// that put the board's indexes and triggers on the source tables.
const configAfterReplacement = (): MigrationConfig[] => configWith({}, 2);

let pool: Knex;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const migrate = (migrationsConfig = configWith()): Promise<void> =>
  new BoardMigrations([{ reality: 'opr', pool }], migrationsConfig, TEST_BOARD_DB_CONFIG).onModuleInit();

const fetchAppliedMigrations = (): Promise<string[]> =>
  fetchValue(`SELECT coalesce(array_agg(name ORDER BY name), '{}') AS value FROM public.board_db_migrations`);

const countBoardRows = (): Promise<number> =>
  fetchValue('SELECT count(*)::int AS value FROM board.eagle_row');

const countBoardTriggers = (): Promise<number> =>
  fetchValue(
    `SELECT count(*)::int AS value FROM pg_trigger
      WHERE NOT tgisinternal
        AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'))`,
  );

const countFetchAgainRows = (): Promise<number> =>
  fetchValue(`SELECT count(*)::int AS value FROM board.change_log WHERE keys = ARRAY['entities:*']`);

const replaceFoxTable = (): Promise<unknown> =>
  pool.raw(
    `CREATE TABLE herd.fox_copy (LIKE herd.fox INCLUDING ALL);
     INSERT INTO herd.fox_copy SELECT * FROM herd.fox;
     UPDATE herd.fox_copy SET name = 'renamed in the copy';
     DROP TABLE herd.fox CASCADE;
     ALTER TABLE herd.fox_copy RENAME TO fox`,
  );

describe('BoardMigrations', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(() => loadSeededSource(pool));

  it('applies the 14 migrations in order to a database that holds only the source tables', async () => {
    await migrate();

    expect(MIGRATIONS).toHaveLength(14);
    expect(
      await fetchValue(`SELECT array_agg(name ORDER BY id) AS value FROM public.board_db_migrations`),
    ).toEqual(MIGRATIONS);
  });

  it('leaves the board built: a flat row for every eagle and the triggers on the source tables', async () => {
    await migrate();

    expect(await fetchValue('SELECT count(*)::int AS value FROM herd.eagle')).toBe(5);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_row')).toBe(5);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM pg_trigger
          WHERE NOT tgisinternal
            AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'))`,
      ),
    ).toBe(57);
  });

  it('logs no change for the first build: the flat table was empty and no board was open on it', async () => {
    await migrate();

    expect(await fetchValue('SELECT count(*)::int AS value FROM board.change_log')).toBe(0);
  });

  it('applies nothing when it runs again', async () => {
    await migrate();
    await migrate();

    expect(await fetchValue('SELECT count(*)::int AS value FROM public.board_db_migrations')).toBe(14);
  });

  it('fails with the reality and the database error when a migration fails, and applies nothing', async () => {
    await pool.raw('CREATE SCHEMA board');

    await expect(migrate()).rejects.toThrow(
      /Board migrations failed for reality opr: [^]*schema "board" already exists/,
    );
    expect(await fetchValue(`SELECT to_regclass('public.board_db_migrations') IS NULL AS value`)).toBe(true);
    expect(await fetchValue(`SELECT to_regclass('board.eagle_row') IS NULL AS value`)).toBe(true);
  });

  it('does not apply a migration whose state is down', async () => {
    await migrate(configWith({ [FINISH_BUILD]: 'down' }));

    expect(await fetchAppliedMigrations()).toEqual(MIGRATIONS.filter((name) => name !== FINISH_BUILD));
  });

  it('reverts the applied migrations whose state is down', async () => {
    await migrate();

    await migrate(configWith({ [SOURCE_TRIGGERS]: 'down', [FINISH_BUILD]: 'down' }));

    expect(await fetchAppliedMigrations()).toEqual(
      MIGRATIONS.filter((name) => name !== SOURCE_TRIGGERS && name !== FINISH_BUILD),
    );
    expect(await countBoardTriggers()).toBe(0);
    expect(await countBoardRows()).toBe(5);
  });

  it('reverts the last migration first, so the triggers are dropped before their functions', async () => {
    await migrate();

    await migrate(configWith({ [ENTITY_TRIGGER_FUNCTIONS]: 'down', [SOURCE_TRIGGERS]: 'down' }));

    expect(await fetchAppliedMigrations()).toEqual(
      MIGRATIONS.filter((name) => name !== ENTITY_TRIGGER_FUNCTIONS && name !== SOURCE_TRIGGERS),
    );
  });

  it('computes the flat rows again when the reverted trigger migration is back to up', async () => {
    await migrate();
    await migrate(configWith({ [SOURCE_TRIGGERS]: 'down' }));
    await pool.raw(`UPDATE herd.fox SET name = 'changed without triggers'`);

    await migrate();

    expect(await fetchAppliedMigrations()).toEqual(MIGRATIONS);
    expect(await countBoardTriggers()).toBe(57);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM board.eagle_row
          WHERE fox_id IS NOT NULL AND fox_name <> 'changed without triggers'`,
      ),
    ).toBe(0);
  });

  it('does nothing more at a start with the same configuration', async () => {
    await migrate();
    const fetchAgainRows = await countFetchAgainRows();

    await migrate();

    expect(await countFetchAgainRows()).toBe(fetchAgainRows);
  });

  it('leaves a replaced source table without its triggers at a start with the same configuration', async () => {
    await migrate();
    await replaceFoxTable();

    await migrate();

    expect(await countBoardTriggers()).toBe(54);
  });

  it('puts the triggers back on a replaced source table and computes the flat rows again when the times applied is raised', async () => {
    await migrate();
    const fetchAgainRows = await countFetchAgainRows();
    await replaceFoxTable();
    expect(await countBoardTriggers()).toBe(54);

    await migrate(configAfterReplacement());

    expect(await countBoardTriggers()).toBe(57);
    expect(await countBoardRows()).toBe(5);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM board.eagle_row
          WHERE fox_id IS NOT NULL AND fox_name <> 'renamed in the copy'`,
      ),
    ).toBe(0);
    expect(await countFetchAgainRows()).toBe(fetchAgainRows + 1);
    expect(
      await fetchValue(
        `SELECT (SELECT count(*) FROM board.change_log WHERE kind = 0 AND 'fox_name' = ANY (changed_fields))
              = (SELECT count(*) FROM board.eagle_row WHERE fox_id IS NOT NULL) AS value`,
      ),
    ).toBe(true);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.missing_source_indexes()')).toBe(0);
  });

  it('applies nothing more at the next start with the raised times applied', async () => {
    await migrate();
    await migrate(configAfterReplacement());
    const fetchAgainRows = await countFetchAgainRows();

    await migrate(configAfterReplacement());

    expect(await countFetchAgainRows()).toBe(fetchAgainRows);
  });

  it('keeps a trigger that a later migration added to the list when the source tables are replaced', async () => {
    await migrate();
    // What a later migration does to add a trigger: it replaces the list and creates what is missing.
    await pool.raw(
      `ALTER FUNCTION board.expected_source_triggers() RENAME TO first_source_triggers;
       CREATE FUNCTION board.expected_source_triggers()
       RETURNS TABLE (source_schema text, source_table text, name_prefix text, function_name text, argument text)
       LANGUAGE sql IMMUTABLE AS $$
         SELECT * FROM board.first_source_triggers()
         UNION ALL VALUES ('herd', 'fox', 'board_added_later', 'on_fox_change', NULL)
       $$;
       SELECT board.create_missing_source_triggers()`,
    );
    expect(await countBoardTriggers()).toBe(60);
    await replaceFoxTable();

    await migrate(configAfterReplacement());

    expect(await countBoardTriggers()).toBe(60);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM pg_trigger
          WHERE tgname LIKE 'board_added_later%' AND tgrelid = 'herd.fox'::regclass`,
      ),
    ).toBe(3);
  });

  it('fails with the reality and the migration when the rebuild fails, and applies nothing of that start', async () => {
    await migrate();
    await replaceFoxTable();
    await pool.raw('ALTER TABLE herd.fox RENAME COLUMN name TO title');

    await expect(migrate(configAfterReplacement())).rejects.toThrow(
      /Board migrations failed for reality opr: Migration 1796256000012_board_source_triggers failed \(up\.sql\): /,
    );
    expect(await countBoardTriggers()).toBe(54);
  });

  it('reverts every migration when the triggers went with a replaced source table', async () => {
    await migrate();
    await replaceFoxTable();

    await migrate(configWith(Object.fromEntries(MIGRATIONS.map((name) => [name, 'down' as const]))));

    expect(await fetchValue(`SELECT to_regnamespace('board') IS NULL AS value`)).toBe(true);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM pg_class
          WHERE relkind = 'i' AND obj_description(oid, 'pg_class') = 'board source index'`,
      ),
    ).toBe(0);
  });

  it('keeps the reverted migrations applied when a later migration of the same start fails', async () => {
    await migrate();
    await pool.raw('DELETE FROM public.board_db_migrations WHERE name = ?', [TABLES]);

    await expect(migrate(configWith({ [FINISH_BUILD]: 'down' }))).rejects.toThrow(
      /Board migrations failed for reality opr: [^]*already exists/,
    );

    expect(await fetchAppliedMigrations()).toEqual(MIGRATIONS.filter((name) => name !== TABLES));
    expect(await countBoardRows()).toBe(5);
  });
});
