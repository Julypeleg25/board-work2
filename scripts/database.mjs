import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const sequence = JSON.parse(
  readFileSync(new URL('../db/install-sequence.json', import.meta.url), 'utf8'),
);
const container = process.env.HERD_TEST_DB_CONTAINER ?? 'herd-standalone-test-db';
const label = 'herd.disposable';
const marker = 'herd-disposable-test';
const port = Number(process.env.HERD_TEST_DB_PORT ?? 55433);
const boardMigrationsDirectory = 'packages/board-db/sql/migrations';
// The migrations whose state is "up" in the board-db configuration file, in its order.
const boardFiles = JSON.parse(readFileSync(root + boardMigrationsDirectory + '.json', 'utf8'))
  .filter(({ state }) => state === 'up')
  .map(({ name }) => boardMigrationsDirectory + '/' + name + '/up.sql');

function docker(args, input) {
  return execFileSync('docker', args, {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

export function sql(text) {
  return docker(
    [
      'exec',
      '-i',
      container,
      'psql',
      '-X',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      '127.0.0.1',
      '-U',
      'postgres',
      '-d',
      'postgres',
    ],
    text,
  );
}

function ownedContainer() {
  const state = JSON.parse(docker(['inspect', container]))[0];
  if (state.Config.Labels?.[label] !== 'true') throw new Error('Refusing an unowned database container');
  return state;
}

export function assertLocalDatabase() {
  ownedContainer();
  if (
    sql(`SELECT current_setting('server_version_num')::int / 10000 = 14
    AND NOT pg_is_in_recovery() AND shobj_description(oid, 'pg_database') = '${marker}'
    FROM pg_database WHERE datname = current_database();`) !== 't'
  ) {
    throw new Error('Expected the marked disposable PostgreSQL 14 primary');
  }
}

export function runFile(file) {
  return sql(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
}

// The board is the migrations of the board-db package that its configuration file marks "up". Each one runs
// in its own transaction here; the service applies them all in one. The service also sets the build chunk size
// for its transaction, and the initial build fails without it.
export function migrateBoard() {
  for (const file of boardFiles) {
    sql(
      "BEGIN;\nSET LOCAL board.eagles_per_build_chunk = '500';\n" +
        readFileSync(root + file, 'utf8') +
        '\nCOMMIT;',
    );
    console.log('Installed ' + file);
  }
}

export function install(files) {
  for (const file of files) {
    runFile(file);
    console.log('Installed ' + file);
  }
}

export async function main(args = process.argv.slice(2)) {
  const [command, ...flags] = args;
  if (command === 'up') {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid test database port');
    const exists = docker(['ps', '-a', '--filter', 'name=^/' + container + '$', '--format', '{{.Names}}']);
    if (exists) {
      ownedContainer();
      docker(['start', container]);
    } else {
      docker([
        'run',
        '-d',
        '--name',
        container,
        '--label',
        label + '=true',
        '-e',
        'POSTGRES_HOST_AUTH_METHOD=trust',
        '-p',
        `127.0.0.1:${port}:5432`,
        'postgis/postgis:14-3.4',
      ]);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        sql('SELECT 1');
        break;
      } catch (error) {
        if (attempt >= 59) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    sql(`COMMENT ON DATABASE postgres IS '${marker}'`);
    console.log('Disposable Herd database ready on loopback port ' + port);
    return;
  }
  if (command === 'down') {
    ownedContainer();
    docker(['rm', '-f', container]);
    return;
  }
  assertLocalDatabase();
  switch (command) {
    case 'install':
      if (!flags.includes('--board-only')) install(sequence.source);
      if (!flags.includes('--source-only')) migrateBoard();
      break;
    case 'seed':
      runFile('db/seed/herd-fixture.sql');
      break;
    case 'reset':
      if (!flags.includes('--reset-local')) throw new Error('Reset requires --reset-local');
      sql(
        'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE; DROP TABLE IF EXISTS public.board_db_migrations, public.board_db_migrations_lock;',
      );
      break;
    default:
      throw new Error('Expected up, down, install, seed or reset --reset-local');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.stderr?.toString().trim() || error.message);
    process.exitCode = 1;
  });
}
