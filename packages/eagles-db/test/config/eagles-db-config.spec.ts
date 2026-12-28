import { describe, expect, it } from 'vitest';
import { loadEaglesDbConfig } from '../../src/config/eagles-db-config';

describe('loadEaglesDbConfig', () => {
  it('returns one reality for each primary URL that is set', () => {
    expect(
      loadEaglesDbConfig({
        HERD_EAGLES_DB_PRIMARY_URL_0: 'postgres://user@host-0/herd',
        HERD_EAGLES_DB_PRIMARY_URL_2: 'postgres://user@host-2/herd',
      }),
    ).toEqual({
      realities: [
        { reality: '0', primaryUrl: 'postgres://user@host-0/herd' },
        { reality: '2', primaryUrl: 'postgres://user@host-2/herd' },
      ],
      drainIntervalMs: 1_000,
      port: 3001,
    });
  });

  it('reads the drain interval and refuses one under 100 milliseconds', () => {
    const environment = { HERD_EAGLES_DB_PRIMARY_URL_0: 'postgres://user@host-0/herd' };

    expect(
      loadEaglesDbConfig({ ...environment, HERD_EAGLES_DB_DRAIN_INTERVAL_MS: '250' }).drainIntervalMs,
    ).toBe(250);
    expect(() => loadEaglesDbConfig({ ...environment, HERD_EAGLES_DB_DRAIN_INTERVAL_MS: '50' })).toThrow(
      'HERD_EAGLES_DB_DRAIN_INTERVAL_MS',
    );
  });

  it('refuses a configuration with no primary URL', () => {
    expect(() => loadEaglesDbConfig({})).toThrow('set HERD_EAGLES_DB_PRIMARY_URL_0, _1 or _2');
  });

  it('refuses a primary URL that is not a URL', () => {
    expect(() => loadEaglesDbConfig({ HERD_EAGLES_DB_PRIMARY_URL_1: 'not a url' })).toThrow(
      'HERD_EAGLES_DB_PRIMARY_URL_1',
    );
  });
});
