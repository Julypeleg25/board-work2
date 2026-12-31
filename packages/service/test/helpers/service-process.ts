import { type ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { TEST_DATABASE_URL } from '../fixtures/herd-fixture';

export interface ServiceExit {
  readonly code: number | null;
  readonly output: string;
}

export const SERVICE_HOST = '127.0.0.1';
export const SERVICE_STARTUP_TIMEOUT_MS = 20_000;
const SERVICE_EXIT_TIMEOUT_MS = 25_000;

const spawnService = (port: string) =>
  spawn(process.execPath, [join(__dirname, '../../dist/main.js')], {
    env: {
      ...process.env,
      PORT: port,
      HERD_PG_URL: TEST_DATABASE_URL,
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

export const findFreePort = async (): Promise<number> => {
  const server = createServer();

  await new Promise<void>((resolve) => server.listen(0, SERVICE_HOST, resolve));

  const address = server.address();

  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));

  if (!address || typeof address === 'string') throw new Error('missing test port');

  return address.port;
};

export const startService = (port: number): Promise<ChildProcess> =>
  new Promise((resolve, reject) => {
    const child = spawnService(String(port));
    let output = '';

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`service startup timed out: ${output}`));
    }, SERVICE_STARTUP_TIMEOUT_MS);

    const failStartup = (): void => {
      clearTimeout(timeout);
      reject(new Error(`service exited during startup: ${output}`));
    };

    const readOutput = (chunk: Buffer): void => {
      output += chunk.toString();

      if (!output.includes('Service is listening')) return;

      clearTimeout(timeout);
      child.off('exit', failStartup);
      resolve(child);
    };

    child.stdout.on('data', readOutput);
    child.stderr.on('data', readOutput);
    child.once('exit', failStartup);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });

export const stopService = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();

      return;
    }

    child.once('exit', () => resolve());
    child.kill();
  });

export const runServiceUntilExit = (port: string): Promise<ServiceExit> =>
  new Promise((resolve, reject) => {
    const child = spawnService(port);
    let output = '';

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`service did not exit: ${output}`));
    }, SERVICE_EXIT_TIMEOUT_MS);

    const readOutput = (chunk: Buffer): void => {
      output += chunk.toString();
    };

    child.stdout.on('data', readOutput);
    child.stderr.on('data', readOutput);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      resolve({ code, output });
    });
  });
