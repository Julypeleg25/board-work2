// Canonical end-to-end smoke. Reuses the maintained real-socket client/service fixture and assertions.
// Requires npm run build and the disposable PostGIS database on loopback 55433; owns its service on 3997.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';
const target = new URL(url);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '55433')
  throw new Error('Smoke recreates fixtures: target must be the disposable loopback database on port 55433');
if (process.env.SMOKE_URL)
  throw new Error('Smoke now owns its service; remove SMOKE_URL and use the canonical integration fixture');
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
const child = spawn(
  process.execPath,
  [
    cli,
    'run',
    '--config',
    'vitest.integration.config.ts',
    'packages/client/test/client-service.integration.spec.ts',
  ],
  {
    cwd: root,
    env: { ...process.env, HERD_PG_URL: url },
    stdio: 'inherit',
    windowsHide: true,
  },
);
child.once('error', (error) => {
  console.error('Smoke runner failed', error.code ?? error.name);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  process.exitCode = code ?? 1;
  if (signal) console.error('Smoke runner interrupted', signal);
});
