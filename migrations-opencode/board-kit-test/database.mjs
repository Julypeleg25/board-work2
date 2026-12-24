// The disposable local database of the Board kit test: PostgreSQL 14 with PostGIS in a Docker container, holding the
// local copy of the source tables (db/init) and the fixture (db/seed). Uses only an image that is already local.
//
//   node database.mjs up     removes this test's old container, starts a fresh one, creates the source tables
//   node database.mjs install  up, then renders the kit into ./rendered and applies its 14 migrations; stays running
//   node database.mjs down   removes this test's container
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTAINER = 'board-kit-test-db';
const LABEL = 'board-kit-test.disposable';
const IMAGE = 'postgis/postgis:14-3.4';
const repositoryRoot = new URL('../../', import.meta.url);

export const connection = { host: '127.0.0.1', port: 55441, user: 'postgres', database: 'postgres' };

function docker(args, input) {
  return execFileSync('docker', args, { input, encoding: 'utf8', windowsHide: true, timeout: 120_000,
                                        stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
}

function psql(sqlText) {
  return docker(['exec', '-i', CONTAINER, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1',
                 '-U', 'postgres', '-d', 'postgres'], sqlText);
}

function removeOwnContainer() {
  const found = docker(['ps', '-a', '--filter', `name=^/${CONTAINER}$`, '--format', '{{.Label "' + LABEL + '"}}|{{.Names}}']);
  if (!found) return;
  if (!found.startsWith('true|')) throw new Error(`Container ${CONTAINER} exists and is not this test's: not touched`);
  docker(['rm', '-f', CONTAINER]);
}

export async function up() {
  removeOwnContainer();
  docker(['run', '-d', '--pull', 'never', '--name', CONTAINER, '--label', LABEL + '=true',
          '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-p', `127.0.0.1:${connection.port}:5432`, IMAGE]);
  for (let attempt = 0; ; attempt++) {
    try {
      // The image restarts PostgreSQL once after its own setup: PostGIS present means that restart is over.
      if (psql("SELECT count(*) FROM pg_available_extensions WHERE name = 'postgis'") === '1'
          && docker(['logs', CONTAINER]).includes('PostgreSQL init process complete')) break;
    } catch (error) {
      if (attempt >= 59) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const sequence = JSON.parse(readFileSync(new URL('db/install-sequence.json', repositoryRoot), 'utf8'));
  for (const file of [...sequence.source, 'db/seed/herd-fixture.sql']) {
    psql(readFileSync(new URL(file, repositoryRoot), 'utf8'));
  }
  return psql('SHOW server_version') + ', PostGIS ' + psql('SELECT postgis_lib_version()');
}

// Renders the kit with names.herd.json into ./rendered and applies each up.sql as one transaction, in version order.
export async function install() {
  const { default: pg } = await import('pg');
  const kitFolder = fileURLToPath(new URL('../board-kit/', import.meta.url));
  const rendered = fileURLToPath(new URL('./rendered/', import.meta.url));
  rmSync(rendered, { recursive: true, force: true });
  execFileSync(process.execPath, [join(kitFolder, 'render.mjs'), join(kitFolder, 'names.herd.json'), rendered]);
  const client = new pg.Client(connection);
  await client.connect();
  try {
    for (const folder of readdirSync(join(rendered, 'migrations')).sort()) {
      await client.query('BEGIN');
      await client.query(readFileSync(join(rendered, 'migrations', folder, 'up.sql'), 'utf8'));
      await client.query('COMMIT');
      console.log('applied ' + folder);
    }
  } finally {
    await client.end();
  }
}

export function down() {
  removeOwnContainer();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (command === 'up') console.log('Test database ready: PostgreSQL ' + (await up()));
  else if (command === 'install') {
    console.log('Test database ready: PostgreSQL ' + (await up()));
    await install();
  } else if (command === 'down') down();
  else throw new Error('Usage: node database.mjs up|install|down');
}
