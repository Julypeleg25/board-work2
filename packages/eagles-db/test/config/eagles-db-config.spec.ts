import { describe, expect, it } from 'vitest';
import { loadEaglesDbConfig } from '../../src/config/eagles-db-config';

describe('loadEaglesDbConfig', () => {
  it('returns one reality for each primary URL that is set', () => {
    expect(
      loadEaglesDbConfig({
        HERD_EAGLES_DB_PRIMARY_URL_OPR: 'postgres://user@host-opr/herd',
        HERD_EAGLES_DB_PRIMARY_URL_SIM: 'postgres://user@host-sim/herd',
      }),
    ).toEqual({
      realities: [
        { reality: 'opr', primaryUrl: 'postgres://user@host-opr/herd' },
        { reality: 'sim', primaryUrl: 'postgres://user@host-sim/herd' },
      ],
      port: 3001,
      changeLogRetentionHours: 3,
    });
  });

  it('takes the change-log retention from the environment', () => {
    expect(
      loadEaglesDbConfig({
        HERD_EAGLES_DB_PRIMARY_URL_OPR: 'postgres://user@host-opr/herd',
        HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS: '24',
      }).changeLogRetentionHours,
    ).toBe(24);
  });

  it('refuses a change-log retention below one hour', () => {
    expect(() =>
      loadEaglesDbConfig({
        HERD_EAGLES_DB_PRIMARY_URL_OPR: 'postgres://user@host-opr/herd',
        HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS: '0',
      }),
    ).toThrow('HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS');
  });

  it('refuses a configuration with no primary URL', () => {
    expect(() => loadEaglesDbConfig({})).toThrow('set HERD_EAGLES_DB_PRIMARY_URL_OPR, _DRL or _SIM');
  });

  it('refuses a primary URL that is not a URL', () => {
    expect(() => loadEaglesDbConfig({ HERD_EAGLES_DB_PRIMARY_URL_DRL: 'not a url' })).toThrow(
      'HERD_EAGLES_DB_PRIMARY_URL_DRL',
    );
  });
});
