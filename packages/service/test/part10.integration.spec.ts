import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());
function failedStart(port: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(__dirname, '../dist/main.js')], {
      env: {
        ...process.env,
        PORT: port,
        HERD_PG_URL: process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
        HERD_PG_PRIMARY_URL: process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`bootstrap did not terminate: ${output}`));
    }, 25000);
    child.stdout.on('data', (data) => {
      output += String(data);
    });
    child.stderr.on('data', (data) => {
      output += String(data);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}
describe('Part 10 process bootstrap', () => {
  it('logs invalid configuration and exits nonzero without an unhandled rejection', async () => {
    const result = await failedStart('invalid');
    expect(result.code).toBe(1);
    expect(result.output).toMatch(/operation: ['"]startup['"]/);
    expect(result.output).not.toContain('UnhandledPromiseRejection');
  });
  it('cleans initialized resources and exits nonzero when its port is occupied', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('missing test port');
      const result = await failedStart(String(address.port));
      expect(result.code).toBe(1);
      expect(result.output).toMatch(/operation: ['"]startup['"]/);
      expect(result.output).toContain('EADDRINUSE');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
