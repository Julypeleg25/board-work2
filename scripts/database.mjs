import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareCatalog } from './catalog.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const sequence = JSON.parse(
  readFileSync(new URL('../db/install-sequence.json', import.meta.url), 'utf8'),
);
const container = 'herd-standalone-test-db';
const label = 'herd.disposable';
const marker = 'herd-disposable-test';
const port = Number(process.env.HERD_TEST_DB_PORT ?? 55433);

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

export function install(section) {
  for (const file of section) {
    if (file === 'db/board/14-board-source-indexes.sql') {
      const reusable = sql(`SELECT c.relname FROM pg_index i
        JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
        JOIN pg_opclass op ON op.oid=i.indclass[0]
        WHERE i.indrelid='herd.eagle'::regclass AND i.indisvalid AND i.indisready
          AND NOT i.indisunique AND i.indnatts=1 AND i.indexprs IS NULL AND i.indpred IS NULL
          AND am.amname='gin' AND op.opcname='jsonb_ops'
          AND i.indkey[0]=(SELECT attnum FROM pg_attribute WHERE attrelid=i.indrelid AND attname='elephantIds')
          AND obj_description(c.oid,'pg_class') IS DISTINCT FROM 'board install: 14-board-source-indexes.sql'
        ORDER BY c.relname LIMIT 1`);
      if (reusable) {
        console.log('Reused source-owned equivalent index ' + reusable);
        continue;
      }
    }
    runFile(file); // One psql autocommit session per file, including concurrent index creation.
    console.log('Installed ' + file);
  }
}

export function check(catalogOnly = false) {
  const triggers = runFile('db/checks/board-expected-triggers.sql');
  if (triggers) throw new Error('Trigger manifest mismatch:\n' + triggers);
  verifyCatalog();
  if (!catalogOnly) {
    const checks = JSON.parse(runFile('db/checks/board-deployment-gate.sql'));
    console.log(JSON.stringify(checks));
    if (checks.some((check) => check.passed !== true)) throw new Error('Board readiness checks failed');
  }
  console.log(
    'Board ' + (catalogOnly ? 'installation' : 'readiness') + ' checks passed; external fidelity unverified',
  );
}

export function verifyCatalog() {
  const manifest = JSON.parse(
    readFileSync(new URL('../db/checks/local-expected.json', import.meta.url), 'utf8'),
  );
  const comparison = compareCatalog(runFile('db/checks/catalog-manifest.sql').split('\n'), manifest);
  if (comparison.missing.length || comparison.unexpected.length) {
    console.error(JSON.stringify(comparison));
    throw new Error('Local schema differs from the expected Herd catalog');
  }
  console.log('Local expected catalog matches; external fidelity EVIDENCE_MISSING');
  return comparison;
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
      // --aggregator installs the trigger-free variant; the flat table is then built by packages/aggregator.
      if (!flags.includes('--source-only'))
        install(flags.includes('--aggregator') ? sequence.boardAggregator : sequence.board);
      break;
    case 'seed':
      runFile('db/seed/herd-fixture.sql');
      break;
    case 'build':
      runFile('db/board/20-board-initial-build.sql');
      break;
    case 'check':
      check(flags.includes('--catalog-only'));
      break;
    case 'schema-check':
      verifyCatalog();
      break;
    case 'source-fidelity':
      verifyCatalog();
      console.error(
        JSON.stringify({
          status: 'PARTIAL',
          independentExternalDefinitions: 'EVIDENCE_MISSING',
          localCatalog: 'LOCAL_CONSISTENT',
          catalogRelation: {
            local: 'materialized view over main and child tables',
            reported: 'materialized view',
            status: 'REPORTED_SHAPE_APPLIED: column types and child key are synthetic, EVIDENCE_MISSING',
          },
          timestampRepresentation:
            'EVIDENCE_MISSING: reported textual comparison does not establish a column type',
          constraintsAndPermissions: 'EVIDENCE_MISSING',
        }),
      );
      process.exitCode = 2;
      break;
    case 'uninstall':
      runFile('db/board/99-board-uninstall.sql');
      break;
    case 'reset':
      if (!flags.includes('--reset-local')) throw new Error('Reset requires --reset-local');
      sql(
        'DROP SCHEMA IF EXISTS board CASCADE; DROP SCHEMA IF EXISTS herd CASCADE; DROP SCHEMA IF EXISTS zoo CASCADE; DROP SCHEMA IF EXISTS upstream CASCADE;',
      );
      break;
    default:
      throw new Error('Expected up, down, install, seed, build, check, uninstall or reset --reset-local');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.stderr?.toString().trim() || error.message);
    process.exitCode = 1;
  });
}
