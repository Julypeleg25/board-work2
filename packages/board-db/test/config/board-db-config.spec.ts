import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBoardDbConfig } from '../../src/config/board-db-config';

const OPR_URL = 'postgresql://owner@opr.test:5432/herd';
const SIM_URL = 'postgresql://owner@sim.test:5432/herd';

const CONFIG_VARIABLES = [
  'HERD_BOARD_DB_PORT',
  'HERD_BOARD_DB_PRIMARY_URL_OPR',
  'HERD_BOARD_DB_PRIMARY_URL_DRL',
  'HERD_BOARD_DB_PRIMARY_URL_SIM',
  'HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS',
  'HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS',
  'HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK',
] as const;

const loadConfigFrom = (environment: Partial<Record<(typeof CONFIG_VARIABLES)[number], string>>) => {
  for (const variable of CONFIG_VARIABLES) vi.stubEnv(variable, environment[variable]);

  return loadBoardDbConfig();
};

describe('loadBoardDbConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the default port and holds one database for each reality that has a URL', () => {
    expect(
      loadConfigFrom({ HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL, HERD_BOARD_DB_PRIMARY_URL_SIM: SIM_URL }),
    ).toEqual({
      port: 3001,
      realityDatabases: [
        { reality: 'opr', url: OPR_URL },
        { reality: 'sim', url: SIM_URL },
      ],
      changeLogRetentionMs: 10_800_000,
      migrationLockTimeoutMs: 30_000,
      eaglesPerBuildChunk: 500,
    });
  });

  it('reads the port from its environment variable', () => {
    expect(loadConfigFrom({ HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL, HERD_BOARD_DB_PORT: '8080' }).port).toBe(
      8080,
    );
  });

  it('reads the change-log retention from its environment variable', () => {
    expect(
      loadConfigFrom({
        HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL,
        HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS: '86400000',
      }).changeLogRetentionMs,
    ).toBe(86_400_000);
  });

  it('reads the migration lock timeout and the eagles of a build chunk from their environment variables', () => {
    expect(
      loadConfigFrom({
        HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL,
        HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS: '5000',
        HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK: '2000',
      }),
    ).toMatchObject({ migrationLockTimeoutMs: 5000, eaglesPerBuildChunk: 2000 });
  });

  it('refuses a build chunk of no eagles', () => {
    expect(() =>
      loadConfigFrom({ HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL, HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK: '0' }),
    ).toThrow('HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK');
  });

  it('refuses a change-log retention below one hour', () => {
    expect(() =>
      loadConfigFrom({
        HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL,
        HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS: '3599999',
      }),
    ).toThrow('HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS');
  });

  it('refuses a port that is not a port number', () => {
    expect(() =>
      loadConfigFrom({ HERD_BOARD_DB_PRIMARY_URL_OPR: OPR_URL, HERD_BOARD_DB_PORT: '70000' }),
    ).toThrow('HERD_BOARD_DB_PORT');
  });

  it('refuses a database URL that is not a URL', () => {
    expect(() => loadConfigFrom({ HERD_BOARD_DB_PRIMARY_URL_DRL: 'not a url' })).toThrow(
      'HERD_BOARD_DB_PRIMARY_URL_DRL',
    );
  });

  it('refuses a configuration with no database', () => {
    expect(() => loadConfigFrom({})).toThrow('set HERD_BOARD_DB_PRIMARY_URL_OPR, _DRL or _SIM');
  });
});
