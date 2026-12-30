import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listMigrationNames } from '@herd/sql-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../src/database/migrations/database-migrations.constants';

const OPR_URL = 'postgresql://owner@opr.test:5432/herd';

const loadKnexfile = async () => (await import('../src/knexfile')).default;

describe('knexfile', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_OPR', OPR_URL);
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_DRL', undefined);
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_SIM', undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('holds one environment for each reality, with the migrations of the service', async () => {
    const knexfile = await loadKnexfile();

    expect(Object.keys(knexfile)).toEqual(['opr', 'drl', 'sim']);
    expect(knexfile.opr).toMatchObject({
      client: 'pg',
      connection: OPR_URL,
      migrations: {
        tableName: BOARD_MIGRATIONS_LOCATION.historyTable,
        schemaName: BOARD_MIGRATIONS_LOCATION.historySchema,
      },
    });
    expect(await knexfile.opr.migrations?.migrationSource?.getMigrations([])).toEqual(
      listMigrationNames(BOARD_MIGRATIONS_LOCATION.migrationsDirectory).map((name) => ({ name })),
    );
  });

  it('names the missing variable when a reality without a URL is used', async () => {
    const { connection } = (await loadKnexfile()).drl;

    expect(connection).toBeTypeOf('function');
    expect(connection).toThrow('HERD_BOARD_DB_PRIMARY_URL_DRL is not set');
  });

  it('fails to load when no reality has a URL', async () => {
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_OPR', undefined);

    await expect(loadKnexfile()).rejects.toThrow('Invalid configuration');
  });
});
