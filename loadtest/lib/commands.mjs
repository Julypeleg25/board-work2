import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createWriteStream } from 'node:fs';

const execute = promisify(execFile);
export async function command(file, args, options = {}) {
  const { stdout } = await execute(file, args, {
    timeout: 20_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    ...options,
  });
  return stdout.trim();
}
export const docker = (...args) => command('docker', args);
/** Read-only Docker queries retry: the Docker API stalls for seconds while the VM is saturated by a load run. */
async function dockerRead(...args) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await command('docker', args, { timeout: 60_000 });
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5_000 * attempt));
    }
  }
}

export async function discover(project, service) {
  const output = await dockerRead(
    'ps',
    '-a',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--filter',
    `label=com.docker.compose.service=${service}`,
    '--format',
    '{{.Names}}',
  );
  return output ? output.split(/\r?\n/).sort() : [];
}

export async function inspect(names) {
  // Deliberately omit Config.Env: it contains database credentials.
  const format =
    '{{$nodeOptions := ""}}{{range .Config.Env}}{{if eq (index (split . "=") 0) "NODE_OPTIONS"}}{{$nodeOptions = .}}{{end}}{{end}}{"name":{{json .Name}},"image":{{json .Image}},"state":{{json .State}},"restarts":{{.RestartCount}},"memory":{{.HostConfig.Memory}},"cpu":{{.HostConfig.NanoCpus}},"nodeOptions":{{json $nodeOptions}},"ports":{{json .NetworkSettings.Ports}},"networks":{{json .NetworkSettings.Networks}},"revision":{{json (index .Config.Labels "org.opencontainers.image.revision")}}}';
  return (await dockerRead('inspect', '--format', format, ...names))
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
}

export async function pg(container, sql) {
  return docker(
    'exec',
    container,
    'sh',
    '-c',
    'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "$1"',
    '--',
    sql,
  );
}

export async function waitHealthy(names, timeoutMs = 180_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const pods = await inspect(names);
    if (
      pods.every((pod) => pod.state.Running && (!pod.state.Health || pod.state.Health.Status === 'healthy'))
    )
      return;
    if (pods.some((pod) => pod.state.OOMKilled || pod.state.Status === 'exited'))
      throw new Error('Pod exited during startup');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error('Pod health deadline exceeded');
}

export async function json(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(options.timeoutMs ?? 10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} at ${new URL(url).pathname}`);
  return response.json();
}

export function runLogged(file, args, path, options = {}) {
  const log = createWriteStream(path);
  const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const done = new Promise((resolve, reject) => {
    child.once('error', (error) => {
      log.end();
      reject(error);
    });
    child.once('close', (code, signal) => {
      log.end();
      resolve({ code, signal });
    });
  });
  return { child, done };
}
