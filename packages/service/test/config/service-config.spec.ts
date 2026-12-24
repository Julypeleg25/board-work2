import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadServiceConfig } from '../../src/config/service-config';

const READ_URL = 'postgresql://reader@standby.test:5432/herd';
const PRIMARY_URL = 'postgres://writer@primary.test:5432/herd';

const CONFIG_VARIABLES = [
  'PORT',
  'HERD_PG_URL',
  'HERD_PG_PRIMARY_URL',
  'HERD_PG_POOL_MAX',
  'HERD_PG_STATEMENT_TIMEOUT_MS',
  'HERD_PG_ACQUIRE_TIMEOUT_MS',
] as const;

const loadConfigFrom = (environment: Partial<Record<(typeof CONFIG_VARIABLES)[number], string>>) => {
  for (const variable of CONFIG_VARIABLES) vi.stubEnv(variable, environment[variable]);

  return loadServiceConfig();
};

describe('loadServiceConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the defaults when only the database URLs are set', () => {
    expect(loadConfigFrom({ HERD_PG_URL: READ_URL, HERD_PG_PRIMARY_URL: PRIMARY_URL })).toEqual({
      port: 3000,
      database: {
        readUrl: READ_URL,
        primaryUrl: PRIMARY_URL,
        readPoolMax: 8,
        acquireTimeoutMs: 10_000,
        readStatementTimeoutMs: 30_000,
      },
    });
  });

  it('reads numeric settings from their environment variables', () => {
    const config = loadConfigFrom({
      HERD_PG_URL: READ_URL,
      HERD_PG_PRIMARY_URL: PRIMARY_URL,
      PORT: '8080',
      HERD_PG_POOL_MAX: '20',
      HERD_PG_STATEMENT_TIMEOUT_MS: '5000',
      HERD_PG_ACQUIRE_TIMEOUT_MS: '1500',
    });

    expect(config.port).toBe(8080);
    expect(config.database).toMatchObject({
      readPoolMax: 20,
      readStatementTimeoutMs: 5000,
      acquireTimeoutMs: 1500,
    });
  });

  it('lists every invalid setting in one error', () => {
    expect(() =>
      loadConfigFrom({
        HERD_PG_URL: 'nope',
        HERD_PG_PRIMARY_URL: PRIMARY_URL,
        PORT: '70000',
        HERD_PG_POOL_MAX: '0',
      }),
    ).toThrow(/^Invalid configuration:\n- PORT: .+\n- HERD_PG_URL: .+\n- HERD_PG_POOL_MAX: .+$/);
  });

  it('requires both database URLs', () => {
    expect(() => loadConfigFrom({})).toThrow(/- HERD_PG_URL: .+\n- HERD_PG_PRIMARY_URL: /);
  });

  it('rejects a database URL that is not a PostgreSQL URL', () => {
    expect(() =>
      loadConfigFrom({ HERD_PG_URL: 'https://standby.test/herd', HERD_PG_PRIMARY_URL: PRIMARY_URL }),
    ).toThrow(/- HERD_PG_URL: /);
  });

  it('rejects the same URL for the read database and the primary', () => {
    expect(() => loadConfigFrom({ HERD_PG_URL: READ_URL, HERD_PG_PRIMARY_URL: READ_URL })).toThrow(
      'HERD_PG_PRIMARY_URL: Primary and read database URLs must be different',
    );
  });

  it('does not put a database URL, which holds a password, into the error', () => {
    const secretUrl = 'mysql://reader:secret@standby.test/herd';

    expect(() => loadConfigFrom({ HERD_PG_URL: secretUrl, HERD_PG_PRIMARY_URL: PRIMARY_URL })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining('secret') }),
    );
  });
});
