import { describe, expect, it } from 'vitest';
import { DEFAULT_INTEREST_LIMITS } from '@herd/contract';
import { loadServiceConfig } from '../src/config/service-config';

describe('loadServiceConfig', () => {
  it('listens on every interface by default, as pods must (Fastify defaults to localhost)', () => {
    const config = loadServiceConfig({});
    expect(config.host).toBe('0.0.0.0');
    expect(config.port).toBe(3000);
    expect(config.entitySubscriptions.maxPerConnection).toEqual(DEFAULT_INTEREST_LIMITS);
  });

  it('reads overrides from the environment', () => {
    const config = loadServiceConfig({ HOST: '127.0.0.1', PORT: '3999', HERD_INTEREST_MAX_MAP: '500' });
    expect(config).toMatchObject({
      host: '127.0.0.1',
      port: 3999,
      interest: { maxPerConnection: { MAP: 500 } },
    });
  });
});
