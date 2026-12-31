import { loadMigrationsConfig, type MigrationConfig, type MigrationState } from '@herd/sql-migrations';
import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BoardMigrations } from '../../../src/database/migrations/board-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../../../src/database/migrations/board-migrations.constants';
import { TEST_BOARD_DB_CONFIG } from '../../fixtures/board-db-config';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

const MIGRATIONS = loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION).map(({ name }) => name);

const FINISH_BUILD = '1796256000013_board_finish_build';
const INITIAL_BUILD = '1796256000012_board_initial_build';
const TABLES = '1796256000001_board_tables';
const ENTITY_TRIGGER_FUNCTIONS = '1796256000007_board_entity_trigger_functions';
const SOURCE_TRIGGERS = '1796256000010_board_source_triggers';

const configWith = (states: Record<string, MigrationState> = {}): MigrationConfig[] =>
  MIGRATIONS.map((name) => ({ name, state: states[name] ?? 'up' }));

let pool: Knex;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const migrate = (migrationsConfig = configWith()): Promise<void> =>
  new BoardMigrations([{ reality: 'opr', pool }], migrationsConfig, TEST_BOARD_DB_CONFIG).onModuleInit();

const fetchAppliedMigrations = (): Promise<string[]> =>
  fetchValue(`SELECT coalesce(array_agg(name ORDER BY name), '{}') AS value FROM public.board_db_migrations`);

const countBoardRows = (): Promise<number> =>
  fetchValue('SELECT count(*)::int AS value FROM board.eagle_row');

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

    await migrate(configWith({ [INITIAL_BUILD]: 'down', [FINISH_BUILD]: 'down' }));

    expect(await fetchAppliedMigrations()).toEqual(
      MIGRATIONS.filter((name) => name !== INITIAL_BUILD && name !== FINISH_BUILD),
    );
    expect(await countBoardRows()).toBe(0);
  });

  it('reverts the last migration first, so the triggers are dropped before their functions', async () => {
    await migrate();

    await migrate(configWith({ [ENTITY_TRIGGER_FUNCTIONS]: 'down', [SOURCE_TRIGGERS]: 'down' }));

    expect(await fetchAppliedMigrations()).toEqual(
      MIGRATIONS.filter((name) => name !== ENTITY_TRIGGER_FUNCTIONS && name !== SOURCE_TRIGGERS),
    );
  });

  it('applies a reverted migration again when its state is back to up', async () => {
    await migrate();
    await migrate(configWith({ [INITIAL_BUILD]: 'down', [FINISH_BUILD]: 'down' }));

    await migrate();

    expect(await fetchAppliedMigrations()).toEqual(MIGRATIONS);
    expect(await countBoardRows()).toBe(5);
  });

  it('keeps the reverted migrations applied when a later migration of the same start fails', async () => {
    await migrate();
    await pool.raw('DELETE FROM public.board_db_migrations WHERE name = ?', [TABLES]);

    await expect(migrate(configWith({ [INITIAL_BUILD]: 'down', [FINISH_BUILD]: 'down' }))).rejects.toThrow(
      /Board migrations failed for reality opr: [^]*already exists/,
    );

    expect(await fetchAppliedMigrations()).toEqual(MIGRATIONS.filter((name) => name !== TABLES));
    expect(await countBoardRows()).toBe(5);
  });
});
