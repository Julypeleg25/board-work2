import knex, { type Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MigrationConfig, MigrationState } from '../src/migrations-config.types';
import { setMigrationStates } from '../src/set-migration-states';
import {
  assertDisposableDatabase,
  TEST_DATABASE_URL,
  TEST_MIGRATIONS_LOCATION,
} from './fixtures/test-migrations';

const configWith = (
  first: MigrationState,
  second: MigrationState,
  secondTimesApplied = 1,
): MigrationConfig[] => [
  { name: '1_first', state: first, timesApplied: 1 },
  { name: '2_second', state: second, timesApplied: secondTimesApplied },
];

let database: Knex;

const migrate = (migrationsConfig: MigrationConfig[]) =>
  setMigrationStates(database, TEST_MIGRATIONS_LOCATION, migrationsConfig, {});

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await database.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const fetchAppliedMigrations = (): Promise<string[]> =>
  fetchValue(
    `SELECT coalesce(array_agg(name ORDER BY id), '{}') AS value FROM public.sql_migrations_test_state`,
  );

const fetchIsTableInstalled = (table: string): Promise<boolean> =>
  fetchValue(`SELECT to_regclass('${table}') IS NOT NULL AS value`);

describe('setMigrationStates', () => {
  beforeAll(async () => {
    database = knex({ client: 'pg', connection: TEST_DATABASE_URL });
    await assertDisposableDatabase(database);
  });

  afterAll(() => database.destroy());

  beforeEach(() =>
    database.raw(
      `DROP SCHEMA IF EXISTS sql_migrations_test CASCADE;
       DROP TABLE IF EXISTS public.sql_migrations_test_state, public.sql_migrations_test_state_lock`,
    ),
  );

  it('applies the migrations whose state is up, in order, and returns their names', async () => {
    expect(await migrate(configWith('up', 'up'))).toEqual({
      revertedMigrations: [],
      appliedMigrations: ['1_first', '2_second'],
    });

    expect(await fetchAppliedMigrations()).toEqual(['1_first', '2_second']);
    expect(await fetchIsTableInstalled('sql_migrations_test.second')).toBe(true);
  });

  it('applies nothing when it runs again', async () => {
    await migrate(configWith('up', 'up'));

    expect(await migrate(configWith('up', 'up'))).toEqual({ revertedMigrations: [], appliedMigrations: [] });
  });

  it('does not apply a migration whose state is down', async () => {
    await migrate(configWith('up', 'down'));

    expect(await fetchAppliedMigrations()).toEqual(['1_first']);
    expect(await fetchIsTableInstalled('sql_migrations_test.second')).toBe(false);
  });

  it('reverts the applied migrations whose state is down, the last one first', async () => {
    await migrate(configWith('up', 'up'));

    expect(await migrate(configWith('down', 'down'))).toEqual({
      revertedMigrations: ['2_second', '1_first'],
      appliedMigrations: [],
    });

    expect(await fetchAppliedMigrations()).toEqual([]);
    expect(await fetchIsTableInstalled('sql_migrations_test.first')).toBe(false);
  });

  it('applies a reverted migration again when its state is back to up', async () => {
    await migrate(configWith('up', 'up'));
    await migrate(configWith('up', 'down'));

    await migrate(configWith('up', 'up'));

    expect(await fetchAppliedMigrations()).toEqual(['1_first', '2_second']);
  });

  it('reverts an applied migration and applies it again when its times applied is raised', async () => {
    await migrate(configWith('up', 'up'));
    await database.raw('INSERT INTO sql_migrations_test.second VALUES (NULL)');

    expect(await migrate(configWith('up', 'up', 2))).toEqual({
      revertedMigrations: ['2_second'],
      appliedMigrations: ['2_second'],
    });

    expect(await fetchValue('SELECT count(*)::int AS value FROM sql_migrations_test.second')).toBe(0);
    expect(await fetchAppliedMigrations()).toEqual(['1_first', '2_second']);
  });

  it('applies nothing when it runs again with the same times applied', async () => {
    await migrate(configWith('up', 'up', 2));
    await migrate(configWith('up', 'up', 2));

    expect(await migrate(configWith('up', 'up', 2))).toEqual({
      revertedMigrations: [],
      appliedMigrations: [],
    });
  });

  it('applies a migration once to a database that never had it, whatever its times applied', async () => {
    expect(await migrate(configWith('up', 'up', 3))).toEqual({
      revertedMigrations: [],
      appliedMigrations: ['1_first', '2_second'],
    });
    expect(await migrate(configWith('up', 'up', 3))).toEqual({
      revertedMigrations: [],
      appliedMigrations: [],
    });
  });

  it('changes nothing when the times applied in the configuration is lower than in the database', async () => {
    await migrate(configWith('up', 'up', 2));

    expect(await migrate(configWith('up', 'up'))).toEqual({ revertedMigrations: [], appliedMigrations: [] });
  });

  it('changes nothing when one migration fails, and names the migration, its file and the database error', async () => {
    await migrate(configWith('up', 'up'));
    await database.raw(`DELETE FROM public.sql_migrations_test_state WHERE name = '1_first'`);

    await expect(migrate(configWith('up', 'down'))).rejects.toThrow(
      new Error('Migration 1_first failed (up.sql): schema "sql_migrations_test" already exists'),
    );

    expect(await fetchAppliedMigrations()).toEqual(['2_second']);
    expect(await fetchIsTableInstalled('sql_migrations_test.second')).toBe(true);
  });
});
