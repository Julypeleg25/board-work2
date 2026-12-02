import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { command, discover, docker, inspect, json, pg, runLogged, waitHealthy } from './lib/commands.mjs';
import { databaseSnapshotSql, metricsUrl, sampler, statementsSql } from './lib/sampling.mjs';
import { plan } from './scenarios.mjs';
import { failureCases, recoverUnderLoad } from './lib/failures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const lab = resolve(here, '../..');
const [system = 'after', filter = '.'] = process.argv.slice(2);
const profile = process.env.PERF_PROFILE ?? 'floor';
const runs = plan(system, profile, filter);
if (process.argv.includes('--plan')) {
  console.log(JSON.stringify(runs, null, 2));
} else {
  await runMatrix().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

async function runMatrix() {
  const project = system === 'after' ? 'herd-loadtest' : 'board-lab';
  const service = system === 'after' ? 'herd-api' : 'board-api';
  const pods = await discover(project, service);
  const expected = Number(process.env.PERF_REPLICAS ?? 4);
  if (pods.length !== expected)
    throw new Error(`Expected ${expected} ${system} pods; discovered ${pods.length}`);
  const proxies = await discover(project, system === 'after' ? 'herd-proxy' : 'proxy');
  if (proxies.length !== 1) throw new Error('Expected one campaign proxy');
  const postgres = await discover('board-lab', 'postgres');
  if (postgres.length !== 1) throw new Error('Expected one board-lab PostgreSQL container');
  const pgContainer = postgres[0];
  const vm = JSON.parse(
    await docker(
      'info',
      '--format',
      '{"memoryBytes":{{.MemTotal}},"cpus":{{.NCPU}},"serverVersion":{{json .ServerVersion}},"os":{{json .OperatingSystem}}}',
    ),
  );
  if (!vm.memoryBytes || !vm.cpus) throw new Error('Docker did not return usable VM resources');
  const revision = await command('git', ['rev-parse', 'HEAD'], { cwd: lab });
  if (await command('git', ['status', '--porcelain'], { cwd: lab }))
    throw new Error('Commit the campaign source before running it');
  const replicatorUrl = process.env.REPLICATOR_URL ?? 'http://127.0.0.1:9400';
  const writer = await json(`${replicatorUrl}/status`);
  // WRITES=off is a diagnostic read-only control (stable projection, replicator paused, PROBE=0): it isolates
  // board-read cost from source-write/trigger maintenance. Its results are never campaign evidence for freshness.
  const writesOff = process.env.WRITES === 'off';
  if (writesOff) {
    if (!writer.paused) throw new Error('WRITES=off requires the replicator to be paused');
    if (process.env.PROBE !== '0')
      throw new Error('WRITES=off requires PROBE=0: freshness is not measured without writes');
  } else if (writer.paused || !Object.values(writer.rates).some((rate) => rate > 0))
    throw new Error('Replicator must be writing before every campaign run');
  const preloaded = await pg(pgContainer, 'SHOW shared_preload_libraries');
  if (!preloaded.includes('pg_stat_statements'))
    throw new Error('Enable pg_stat_statements in the approved lab PostgreSQL before running');
  await pg(pgContainer, 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements');
  const dataset = JSON.parse(
    await pg(
      pgContainer,
      `SELECT json_build_object(
    'eagles', (SELECT count(*) FROM herd.eagle),
    'projectedEagles', (SELECT count(*) FROM board.eagle_row WHERE kind=0),
    'eagleBytes', pg_total_relation_size('herd.eagle')::text,
    'mooseBytes', pg_total_relation_size('herd.moose')::text,
    'elephantBytes', pg_total_relation_size('herd.elephant')::text,
    'otterBytes', pg_total_relation_size('herd.otter')::text)`,
    ),
  );
  if (dataset.eagles < 200_000 || dataset.projectedEagles < 200_000)
    throw new Error(
      'A reference-size dataset/projection is required; fixture results cannot satisfy this campaign',
    );
  const k6 = process.env.K6_BIN ?? 'k6';
  const k6Version = await command(k6, ['version']);
  const injector = process.env.INJECTOR ?? 'http://127.0.0.1:9500';
  await json(`${injector}/probe`);
  const fault = process.env.FAILURE_CASE;
  if (fault && (system !== 'after' || !failureCases.includes(fault)))
    throw new Error('Failure cases require the after system and a recognized FAILURE_CASE');
  const resultDir = resolve(process.env.RESULTS_DIR ?? join(here, 'results'));
  await mkdir(resultDir, { recursive: true });
  const campaign = process.env.CAMPAIGN_ID ?? new Date().toISOString().replace(/[:.]/g, '-');
  const other = await discover(
    system === 'after' ? 'board-lab' : 'herd-loadtest',
    system === 'after' ? 'board-api' : 'herd-api',
  );
  if (other.length) await command('docker', ['stop', ...other], { timeout: 180_000 });
  const base = {
    campaignId: campaign,
    dataset,
    revision,
    vm,
    k6Version,
    expectedPods: expected,
    profile,
    system,
    sourceWriter: writer.mode,
    sourceWrites: writesOff ? 'off' : 'on',
    thresholds: {
      state: 'PROPOSED',
      firstPaintP95Ms: Number(process.env.FIRST_PAINT_P95_MS ?? 5000),
      changeP95Ms: Number(process.env.CHANGE_P95_MS ?? 2000),
      sourceWriteP95BudgetMs: null,
    },
    topology: 'single-primary Docker lab; production Patroni/auth are external gates',
  };
  for (const run of runs) {
    const name = `${campaign}-${profile}-${system}-${run.name}${fault ? `-${fault}` : ''}`;
    const out = join(resultDir, name);
    const manifest = {
      ...base,
      ...run,
      name,
      failureCase: fault,
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
    };
    await writeFile(`${out}.manifest.json`, JSON.stringify(manifest, null, 2), { flag: 'wx' });
    let sampling;
    let load;
    let failure;
    const recoveryAbort = new AbortController();
    try {
      await command('docker', ['restart', ...pods], { timeout: 180_000 }); // graceful stop of 4 pods exceeds the 20 s query timeout
      await waitHealthy(pods);
      await refreshProxy(proxies[0], pods, out);
      const beforePods = await inspect(pods);
      for (const pod of beforePods) {
        if (pod.memory !== run.memoryMiB * 1024 * 1024 || pod.cpu !== Math.round(run.cpuLimit * 1e9)) {
          throw new Error(
            `Resource mismatch on ${pod.name}; expected ${run.cpuLimit} CPU and ${run.memoryMiB} MiB`,
          );
        }
        if (!pod.nodeOptions.includes(`--max-old-space-size=${Math.floor(run.memoryMiB * 0.7)}`))
          throw new Error(`NODE_OPTIONS does not match the memory profile on ${pod.name}`);
        if (pod.revision !== revision) throw new Error(`Image/source revision mismatch on ${pod.name}`);
      }
      manifest.beforePods = beforePods;
      const before = JSON.parse(await pg(pgContainer, databaseSnapshotSql));
      manifest.connectionBudget =
        system === 'after'
          ? {
              serviceMaximum: expected * (Number(process.env.HERD_PG_POOL_MAX ?? 10) + 1 + 3),
              maxConnections: before.maxConnections,
              excludes:
                'replicator, injector, administration and all other applications; primary URL shares read pool in this lab',
            }
          : {
              serviceMaximum: expected * Number(process.env.DB_POOL_MAX ?? 10),
              maxConnections: before.maxConnections,
            };
      if (manifest.connectionBudget.serviceMaximum + 10 >= before.maxConnections)
        throw new Error('Insufficient PostgreSQL connection headroom');
      await writeFile(`${out}.pg-statements.before.json`, await pg(pgContainer, statementsSql));
      sampling = sampler({
        out,
        pods,
        pgContainer,
        replicatorUrl,
        tolerateUnavailable: fault === 'pg-restart' || fault === 'slow-db',
        onUnavailable: (error) => {
          failure = error;
          load?.child.kill();
        },
      });
      await sampling.started;
      if (failure) throw failure;
      const env = {
        ...process.env,
        SYSTEM: system,
        USERS: String(run.users),
        BOARDS: String(run.boards),
        DURATION_S: String(run.durationS),
        RUN_NAME: name,
        CATALOG_DIR: resolve(lab, 'tools/loadgen').replaceAll('\\', '/'),
        RESULTS_DIR: resultDir.replaceAll('\\', '/'),
        WS_URL: process.env.WS_URL ?? `ws://127.0.0.1:${system === 'after' ? 8090 : 8080}/graphql`,
        HTTP_URL: process.env.HTTP_URL ?? `http://127.0.0.1:${system === 'after' ? 8090 : 8080}/graphql`,
        INJECTOR: injector,
        ...run.env,
      };
      if (process.env.DURATION_S) env.RAMP_S = process.env.RAMP_S ?? '5';
      const exportedKeys = [
        'SYSTEM',
        'USERS',
        'BOARDS',
        'DURATION_S',
        'RUN_NAME',
        'CATALOG_DIR',
        'RESULTS_DIR',
        'WS_URL',
        'HTTP_URL',
        'INJECTOR',
        'RAMP_S',
        'LIMIT',
        'GROUPING',
        'SORT',
        'FILTERS',
        'CATALOG',
        'DETAILS',
        'MAP',
        'SEARCH',
        'PROBE',
        'PROBE_EVERY_S',
        'OPTIONS_EVERY_S',
        'SEED',
        'VISIBLE',
        'FIRST_PAINT_P95_MS',
        'CHANGE_P95_MS',
      ];
      const k6Env = exportedKeys
        .filter((key) => env[key] !== undefined)
        .flatMap((key) => ['-e', `${key}=${env[key]}`]);
      load = runLogged(
        k6,
        ['run', '--quiet', '--include-system-env-vars=false', ...k6Env, join(here, 'k6/board-load.js')],
        `${out}.k6.log`,
        { env },
      );
      manifest.loadStartedAt = new Date().toISOString();
      const recovery = fault
        ? recoverUnderLoad({
            name: fault,
            out,
            pods: beforePods,
            pgContainer,
            replicatorUrl,
            injector,
            signal: recoveryAbort.signal,
          }).catch((error) => ({ status: 'FAILED', error: error.message }))
        : undefined;
      const exit = await load.done;
      manifest.loadEndedAt = new Date().toISOString();
      if (Date.parse(manifest.loadEndedAt) - Date.parse(manifest.loadStartedAt) < run.durationS * 1000)
        recoveryAbort.abort();
      if (recovery) manifest.failureEvidence = await recovery;
      const samples = await sampling.stop();
      sampling = undefined;
      if (failure) throw failure;
      const summary = JSON.parse(await readFile(`${out}.json`, 'utf8'));
      const after = JSON.parse(await pg(pgContainer, databaseSnapshotSql));
      await writeFile(`${out}.pgdelta.json`, JSON.stringify({ before, after }, null, 2));
      await writeFile(`${out}.pg-statements.after.json`, await pg(pgContainer, statementsSql));
      const afterPods = await inspect(pods);
      for (const pod of afterPods) {
        if (!pod.state.Running) continue;
        const response = await fetch(metricsUrl(pod), { signal: AbortSignal.timeout(10_000) });
        if (response.ok) {
          const metrics = await response.text();
          const podName = pod.name.replace(/^\//, '');
          await appendFile(
            `${out}.${podName}.metrics.ndjson`,
            JSON.stringify({ at: new Date().toISOString(), metrics }) + '\n',
          );
          await writeFile(`${out}.${podName}.metrics.txt`, metrics);
        } else if (response.status !== 404) throw new Error('Final metrics scrape failed');
      }
      const writerAfter = await json(`${replicatorUrl}/status`);
      if (writerAfter.paused && !writesOff) throw new Error('Replicator stopped writing during the run');
      const totals = (snapshot, field) =>
        (snapshot?.streams ?? []).reduce((sum, stream) => sum + Number(stream[field] ?? 0), 0);
      manifest.writerProgress = totals(writerAfter, 'txns') > totals(samples.firstWriter, 'txns');
      manifest.writerErrors = totals(writerAfter, 'errors') - totals(samples.firstWriter, 'errors');
      const counts = (metric) => summary.metrics[metric]?.values?.count ?? 0;
      manifest.opened = counts('boards_opened');
      manifest.painted = counts('boards_painted');
      manifest.k6Exit = exit;
      manifest.afterPods = afterPods;
      manifest.samplingErrors = samples.errors;
      const intended = manifest.failureEvidence?.intentionalPodState;
      const unstable = afterPods.some((pod, index) => {
        const reference =
          fault === 'pod-restart' && pod.name === intended?.name ? intended : beforePods[index];
        return (
          pod.state.OOMKilled ||
          !pod.state.Running ||
          pod.restarts !== reference.restarts ||
          pod.state.StartedAt !== reference.state.StartedAt
        );
      });
      manifest.status =
        exit.code === 0 &&
        manifest.opened === run.plannedBoards &&
        manifest.painted === run.plannedBoards &&
        !unstable &&
        manifest.writerProgress &&
        manifest.writerErrors === 0 &&
        samples.errors.length === 0
          ? 'COMPLETED'
          : 'FAILED';
      manifest.failure = unstable ? 'Unexpected pod exit/OOM/restart' : undefined;
      if (fault) {
        const events = manifest.failureEvidence?.events ?? [];
        const exercisedDuringLoad =
          events.length >= 2 &&
          events[0].at >= manifest.loadStartedAt &&
          events[1].at <= manifest.loadEndedAt;
        manifest.status =
          !unstable && exercisedDuringLoad && manifest.failureEvidence.status === 'VERIFIED'
            ? 'EXERCISED'
            : 'FAILED';
      }
      console.log(
        `${name}: ${manifest.status}, painted ${manifest.painted}/${run.plannedBoards}, opened ${manifest.opened}`,
      );
      // Pod exits/OOM are failed capacity points; the next scenario starts with clean bounded pods.
      // Docker/DB unavailability still aborts high-load work and preserves a censored artifact.
    } catch (error) {
      if (manifest.status !== 'FAILED') manifest.status = 'CENSORED';
      manifest.failure = error.message;
      throw error;
    } finally {
      recoveryAbort.abort();
      load?.child.kill();
      if (sampling) manifest.sampling = await sampling.stop();
      manifest.finishedAt = new Date().toISOString();
      await writeFile(`${out}.manifest.json.next`, JSON.stringify(manifest, null, 2));
      await rename(`${out}.manifest.json.next`, `${out}.manifest.json`);
    }
  }
}

async function refreshProxy(proxy, pods, out) {
  // Explicit membership avoids a one-time service-name DNS lookup hiding replicas.
  const servers = pods.map((name) => `  server ${name}:3000;`).join('\n');
  const template = await readFile(join(here, 'deploy/nginx.conf'), 'utf8');
  const config = template.replace(/upstream herd_api\s*\{[^}]*\}/, `upstream herd_api {\n${servers}\n}`);
  const target = `${out}.nginx.conf`;
  await writeFile(target, config.replaceAll('8090', system === 'after' ? '8090' : '8080'));
  const files =
    system === 'after'
      ? ['-f', join(here, 'deploy/docker-compose.yml')]
      : ['-f', join(lab, 'docker-compose.yml'), '-f', join(here, 'deploy/before-resources.yml')];
  await command(
    'docker',
    [
      'compose',
      ...files,
      '--env-file',
      join(lab, '.env'),
      'up',
      '-d',
      '--no-deps',
      '--force-recreate',
      system === 'after' ? 'herd-proxy' : 'proxy',
    ],
    { env: { ...process.env, HERD_NGINX_CONF: target }, timeout: 120_000 },
  );
  await waitHealthy([proxy]);
  const effective = await docker('exec', proxy, 'nginx', '-T');
  if (!pods.every((name) => effective.includes(`server ${name}:3000`)))
    throw new Error('Proxy upstream does not cover every pod');
}
