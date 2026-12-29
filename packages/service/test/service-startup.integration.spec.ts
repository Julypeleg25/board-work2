import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import { runServiceUntilExit } from './helpers/service-process';

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

describe('service startup failure', () => {
  it('logs invalid configuration and exits nonzero without an unhandled rejection', async () => {
    const result = await runServiceUntilExit('invalid');

    expect(result.code).toBe(1);
    expect(result.output).toContain('Service startup failed');
    expect(result.output).not.toContain('UnhandledPromiseRejection');
  });

  it('cleans initialized resources and exits nonzero when its port is occupied', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));

    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('missing test port');

      const result = await runServiceUntilExit(String(address.port));

      expect(result.code).toBe(1);
      expect(result.output).toContain('Service startup failed');
      expect(result.output).toContain('EADDRINUSE');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
