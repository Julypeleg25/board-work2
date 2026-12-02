import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const primary = 'herd-standalone-cluster-primary';
export const standby = 'herd-standalone-cluster-standby';
const network = 'herd-standalone-cluster-net';
const image = 'postgis/postgis:14-3.4';
const label = 'herd.disposable=true';
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
export const query = (container, text) =>
  docker(
    'exec',
    '-u',
    'postgres',
    container,
    'psql',
    '-X',
    '-qAt',
    '-v',
    'ON_ERROR_STOP=1',
    '-h',
    '127.0.0.1',
    '-d',
    'postgres',
    '-c',
    text,
  );

function owned(name, kind = 'container') {
  const value = JSON.parse(docker(kind === 'network' ? 'network' : 'container', 'inspect', name))[0];
  const labels = kind === 'network' ? value.Labels : value.Config.Labels;
  if (labels?.['herd.disposable'] !== 'true') throw new Error('Refusing an unowned cluster object');
  return value;
}

async function waitFor(container, text) {
  for (let attempt = 0; ; attempt++) {
    try {
      if (query(container, text) === 't') return;
    } catch {
      /* Database is starting. */
    }
    if (attempt >= 89) throw new Error('Cluster readiness deadline exceeded');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

export async function cluster(command) {
  if (command === 'down') {
    for (const name of [standby, primary]) {
      if (docker('ps', '-a', '--filter', 'name=^/' + name + '$', '--format', '{{.Names}}')) {
        owned(name);
        docker('rm', '-f', '-v', name);
      }
    }
    if (docker('network', 'ls', '--filter', 'name=^' + network + '$', '--format', '{{.Name}}')) {
      owned(network, 'network');
      docker('network', 'rm', network);
    }
    return;
  }
  if (command !== 'up') throw new Error('Expected up or down');
  const primaryPort = Number(process.env.HERD_CLUSTER_PRIMARY_PORT ?? 55434);
  const standbyPort = Number(process.env.HERD_CLUSTER_STANDBY_PORT ?? 55435);
  if (
    ![primaryPort, standbyPort].every((p) => Number.isInteger(p) && p >= 1024 && p <= 65535) ||
    primaryPort === standbyPort
  )
    throw new Error('Expected distinct valid cluster ports');
  // Recreate only objects with this runner's explicit ownership label.
  await cluster('down');
  docker('network', 'create', '--label', label, network);
  docker(
    'run',
    '-d',
    '--name',
    primary,
    '--label',
    label,
    '--network',
    network,
    '-p',
    `127.0.0.1:${primaryPort}:5432`,
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    image,
    '-c',
    'wal_level=replica',
    '-c',
    'max_wal_senders=5',
    '-c',
    'hot_standby=on',
  );
  await waitFor(primary, 'SELECT NOT pg_is_in_recovery()');
  query(primary, "COMMENT ON DATABASE postgres IS 'herd-disposable-test'");
  docker(
    'exec',
    primary,
    'bash',
    '-c',
    "echo 'host replication all all trust' >> /var/lib/postgresql/data/pg_hba.conf",
  );
  query(primary, "SELECT pg_reload_conf(); SELECT pg_create_physical_replication_slot('herd_standby', true)");
  docker(
    'run',
    '-d',
    '--name',
    standby,
    '--label',
    label,
    '--network',
    network,
    '-p',
    `127.0.0.1:${standbyPort}:5432`,
    '--user',
    'postgres',
    '--entrypoint',
    'bash',
    image,
    '-c',
    `set -e
     pg_basebackup -h ${primary} -U postgres -D /var/lib/postgresql/standby -R -X stream -S herd_standby
     chmod 700 /var/lib/postgresql/standby
     exec postgres -D /var/lib/postgresql/standby -c hot_standby=on -c listen_addresses='*'`,
  );
  await waitFor(standby, 'SELECT pg_is_in_recovery()');
  console.log(
    'Disposable primary and streaming standby ready on loopback ports ' + primaryPort + '/' + standbyPort,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  cluster(process.argv[2]).catch((error) => {
    console.error(error.stderr?.toString().trim() || error.message);
    process.exitCode = 1;
  });
}
