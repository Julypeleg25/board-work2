import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEaglesDbConfig } from '../../src/config/eagles-db-config';

const OPR_URL = 'postgresql://owner@opr.test:5432/herd';
const SIM_URL = 'postgresql://owner@sim.test:5432/herd';

const CONFIG_VARIABLES = [
  'HERD_EAGLES_DB_PORT',
  'HERD_EAGLES_DB_PRIMARY_URL_OPR',
  'HERD_EAGLES_DB_PRIMARY_URL_DRL',
  'HERD_EAGLES_DB_PRIMARY_URL_SIM',
  'HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS',
] as const;

const loadConfigFrom = (environment: Partial<Record<(typeof CONFIG_VARIABLES)[number], string>>) => {
  for (const variable of CONFIG_VARIABLES) vi.stubEnv(variable, environment[variable]);

  return loadEaglesDbConfig();
};

describe('loadEaglesDbConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the default port and holds one database for each reality that has a URL', () => {
    expect(
      loadConfigFrom({ HERD_EAGLES_DB_PRIMARY_URL_OPR: OPR_URL, HERD_EAGLES_DB_PRIMARY_URL_SIM: SIM_URL }),
    ).toEqual({
      port: 3001,
      realityDatabases: [
        { reality: 'opr', url: OPR_URL },
        { reality: 'sim', url: SIM_URL },
      ],
      changeLogRetentionHours: 3,
    });
  });

  it('reads the port from its environment variable', () => {
    expect(
      loadConfigFrom({ HERD_EAGLES_DB_PRIMARY_URL_OPR: OPR_URL, HERD_EAGLES_DB_PORT: '8080' }).port,
    ).toBe(8080);
  });

  it('reads the change-log retention from its environment variable', () => {
    expect(
      loadConfigFrom({
        HERD_EAGLES_DB_PRIMARY_URL_OPR: OPR_URL,
        HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS: '24',
      }).changeLogRetentionHours,
    ).toBe(24);
  });

  it('refuses a change-log retention below one hour', () => {
    expect(() =>
      loadConfigFrom({
        HERD_EAGLES_DB_PRIMARY_URL_OPR: OPR_URL,
        HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS: '0',
      }),
    ).toThrow('HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS');
  });

  it('refuses a port that is not a port number', () => {
    expect(() =>
      loadConfigFrom({ HERD_EAGLES_DB_PRIMARY_URL_OPR: OPR_URL, HERD_EAGLES_DB_PORT: '70000' }),
    ).toThrow('HERD_EAGLES_DB_PORT');
  });

  it('refuses a database URL that is not a URL', () => {
    expect(() => loadConfigFrom({ HERD_EAGLES_DB_PRIMARY_URL_DRL: 'not a url' })).toThrow(
      'HERD_EAGLES_DB_PRIMARY_URL_DRL',
    );
  });

  it('refuses a configuration with no database', () => {
    expect(() => loadConfigFrom({})).toThrow('set HERD_EAGLES_DB_PRIMARY_URL_OPR, _DRL or _SIM');
  });
});
