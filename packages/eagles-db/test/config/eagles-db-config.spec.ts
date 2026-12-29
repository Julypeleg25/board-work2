import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEaglesDbConfig } from '../../src/config/eagles-db-config';

const loadConfigFrom = (environment: { HERD_EAGLES_DB_PORT?: string }) => {
  vi.stubEnv('HERD_EAGLES_DB_PORT', environment.HERD_EAGLES_DB_PORT);

  return loadEaglesDbConfig();
};

describe('loadEaglesDbConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the default port when none is set', () => {
    expect(loadConfigFrom({})).toEqual({ port: 3001 });
  });

  it('reads the port from its environment variable', () => {
    expect(loadConfigFrom({ HERD_EAGLES_DB_PORT: '8080' })).toEqual({ port: 8080 });
  });

  it('refuses a port that is not a port number', () => {
    expect(() => loadConfigFrom({ HERD_EAGLES_DB_PORT: '70000' })).toThrow('HERD_EAGLES_DB_PORT');
  });
});
