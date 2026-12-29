import { readdirSync } from 'node:fs';
import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseMigrations } from '../../../src/database/migrations/database-migrations';
import { MIGRATIONS_DIRECTORY } from '../../../src/database/migrations/database-migrations.constants';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

const MIGRATIONS = readdirSync(MIGRATIONS_DIRECTORY).sort();

let pool: Knex;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await pool.raw<{ rows: { value: TValue }[] }>(sql)).rows[0].value;

const migrate = (): Promise<void> => new DatabaseMigrations([{ reality: 'opr', pool }]).onModuleInit();

describe('DatabaseMigrations', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(() => loadSeededSource(pool));

  it('applies the 14 migrations in order to a database that holds only the source tables', async () => {
    await migrate();

    expect(MIGRATIONS).toHaveLength(14);
    expect(
      await fetchValue(`SELECT array_agg(name ORDER BY id) AS value FROM public.eagles_db_migrations`),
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

    expect(await fetchValue('SELECT count(*)::int AS value FROM public.eagles_db_migrations')).toBe(14);
  });

  it('fails with the reality and the database error when a migration fails, and applies nothing', async () => {
    await pool.raw('CREATE SCHEMA board');

    await expect(migrate()).rejects.toThrow(
      /Database migrations failed for reality opr: [^]*schema "board" already exists/,
    );
    expect(await fetchValue('SELECT count(*)::int AS value FROM public.eagles_db_migrations')).toBe(0);
    expect(await fetchValue(`SELECT to_regclass('board.eagle_row') IS NULL AS value`)).toBe(true);
  });
});
