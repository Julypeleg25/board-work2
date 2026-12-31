// Runs one scenario and records its result.
//
//   node performance/run.mjs <scenario> [--save-baseline]
//
// It reads the environment (see performance/README.md), then:
//   1. asks the writer what data the database holds,
//   2. reads the service's metrics,
//   3. runs k6,
//   4. reads the service's metrics again,
//   5. writes performance/results/<time>-<scenario>.json,
//   6. compares the result with performance/baselines/<environment>/<scenario>.json, if that file exists.
//
// The exit code is 1 when a k6 threshold failed or a time got worse than the baseline allows.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const suiteDirectory = dirname(fileURLToPath(import.meta.url));
const scenariosDirectory = join(suiteDirectory, 'k6', 'scenarios');
const resultsDirectory = join(suiteDirectory, 'results');
const scenarioNames = readdirSync(scenariosDirectory).map((fileName) => fileName.replace(/\.js$/, ''));
const [scenario, ...flags] = process.argv.slice(2);

if (!scenarioNames.includes(scenario)) {
  console.error(`Usage: node performance/run.mjs <${scenarioNames.join('|')}> [--save-baseline]`);
  process.exit(2);
}

const environmentName = process.env.PERFORMANCE_ENVIRONMENT ?? 'local';
// How much worse than the baseline a time may be before the run fails: 0.25 allows 25%.
const tolerance = Number(process.env.PERFORMANCE_TOLERANCE ?? 0.25);
// "docker" runs the k6 image; anything else is the path of a k6 program on this machine.
const k6Program = process.env.K6 ?? 'docker';
const k6Image = process.env.K6_IMAGE ?? 'grafana/k6:latest';
// The addresses k6 uses. With K6=docker they are seen from inside the container.
const webSocketUrl = process.env.SERVICE_WS_URL ?? 'ws://host.docker.internal:8090/graphql';
const writerUrlForK6 = process.env.WRITER_URL ?? 'http://host.docker.internal:9500';
// The addresses this program uses, from the machine it runs on.
const writerUrl = process.env.WRITER_URL_FROM_HERE ?? 'http://127.0.0.1:9500';
const metricsUrls = (process.env.SERVICE_METRICS_URLS ?? 'http://127.0.0.1:8090/metrics')
  .split(',')
  .filter(Boolean);
const scenarioSettingNames = [
  'CHARACTER_TYPE',
  'EAGLES',
  'USERS',
  'DURATION_S',
  'RAMP_S',
  'BOARD_SIZE',
  'BOARD_FILTERS',
  'COUNTS_PER_USER',
  'VIEWPORT_ROWS',
  'SCROLL_EVERY_S',
  'ABANDON_AFTER_MS',
  'DISTINCT_BOARDS',
  'BOARDS_PER_USER',
  'FIRST_RESULT_TIMEOUT_S',
  'THINK_MS',
  'CHURN_PER_S',
  'PROBES',
  'PROBE_EVERY_S',
  'BULK_EAGLES',
  'QUIET_S',
  'MAX_WAIT_S',
  'AFTER_STORM_S',
];
const scenarioSettings = Object.fromEntries(
  scenarioSettingNames
    .filter((name) => process.env[name] !== undefined)
    .map((name) => [name, process.env[name]]),
);

const fetchJson = async (url) => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });

    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
};

/** Adds up every sample of the named metrics over all pods. A histogram is read by its _sum and _count. */
const readServiceMetrics = async () => {
  const totals = {};

  for (const metricsUrl of metricsUrls) {
    let text;
    try {
      text = await (await fetch(metricsUrl, { signal: AbortSignal.timeout(5000) })).text();
    } catch {
      return undefined;
    }
    for (const line of text.split('\n')) {
      const sample = /^([a-zA-Z_:][\w:]*)(\{[^}]*\})?\s+(\S+)$/.exec(line);
      if (!sample || /_bucket$/.test(sample[1])) continue;
      const key = sample[1] + (sample[2] ?? '');
      totals[key] = (totals[key] ?? 0) + Number(sample[3]);
    }
  }

  return totals;
};

/** What the service itself measured during the run: the mean of each duration, and each counter's increase. */
const describeServiceSide = (before, after) => {
  if (!before || !after) return undefined;
  const serviceSide = {
    memoryBytesBefore: before.process_resident_memory_bytes,
    memoryBytesAfter: after.process_resident_memory_bytes,
  };

  for (const key of Object.keys(after)) {
    const increase = after[key] - (before[key] ?? 0);

    if (key.includes('_seconds_sum')) {
      const countIncrease =
        after[key.replace('_sum', '_count')] - (before[key.replace('_sum', '_count')] ?? 0);
      if (countIncrease > 0)
        serviceSide[key.replace('_seconds_sum', '_mean_ms')] = (increase / countIncrease) * 1000;
    } else if (/_total(\{|$)/.test(key) && increase > 0) {
      serviceSide[key] = increase;
    }
  }

  return serviceSide;
};

const readRevision = () => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: suiteDirectory,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
};

const runK6 = (summaryFileName) => {
  const environment = { SERVICE_WS_URL: webSocketUrl, WRITER_URL: writerUrlForK6, ...scenarioSettings };

  if (k6Program !== 'docker') {
    return spawnSync(
      k6Program,
      [
        'run',
        '--summary-export',
        join(resultsDirectory, summaryFileName),
        join(scenariosDirectory, scenario + '.js'),
      ],
      { stdio: 'inherit', env: { ...process.env, ...environment } },
    ).status;
  }

  return spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '-u',
      '0',
      '-v',
      `${join(suiteDirectory, 'k6')}:/k6:ro`,
      '-v',
      `${resultsDirectory}:/results`,
      ...Object.entries(environment).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
      k6Image,
      'run',
      '--summary-export',
      `/results/${summaryFileName}`,
      `/k6/scenarios/${scenario}.js`,
    ],
    { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' } },
  ).status;
};

/** Keeps what a result is compared by: for a time its median, 95th percentile and maximum; for a counter its count. */
const summariseK6Metrics = (k6Summary) =>
  Object.fromEntries(
    Object.entries(k6Summary.metrics)
      .filter(([name]) => !/^(vus|iteration|data_|ws_|http_req|checks|iterations)/.test(name))
      .map(([name, metric]) => [
        name,
        metric.med === undefined
          ? { count: metric.count }
          : { median: metric.med, p95: metric['p(95)'], max: metric.max },
      ]),
  );

const compareWithBaseline = (metrics, baselineFile) => {
  if (!existsSync(baselineFile)) {
    console.log(
      `\nNo baseline for this scenario in "${environmentName}". Run with --save-baseline to keep this result as one.`,
    );

    return [];
  }
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  const regressions = [];

  console.log(`\nAgainst the baseline of ${baseline.startedAt} (revision ${baseline.revision}), p95:`);
  for (const [name, baselineMetric] of Object.entries(baseline.metrics)) {
    const currentMetric = metrics[name];
    if (baselineMetric.p95 === undefined || currentMetric?.p95 === undefined || !name.endsWith('_ms'))
      continue;
    const isWorse = currentMetric.p95 > baselineMetric.p95 * (1 + tolerance);

    console.log(
      `  ${name.padEnd(30)} ${baselineMetric.p95.toFixed(0).padStart(8)} -> ${currentMetric.p95.toFixed(0).padStart(8)} ms${isWorse ? '   WORSE' : ''}`,
    );
    if (isWorse) regressions.push(name);
  }

  return regressions;
};

mkdirSync(resultsDirectory, { recursive: true });

const startedAt = new Date().toISOString();
const resultName = `${startedAt.replace(/[:.]/g, '-')}-${scenario}`;
const dataset = await fetchJson(`${writerUrl}/dataset`);
const metricsBefore = await readServiceMetrics();

if (!metricsBefore)
  console.log(
    `The service's metrics could not be read from ${metricsUrls.join(', ')}; the result will hold k6's side only.`,
  );

const k6ExitCode = runK6(resultName + '.k6.json');
const metricsAfter = await readServiceMetrics();
const k6Summary = JSON.parse(readFileSync(join(resultsDirectory, resultName + '.k6.json'), 'utf8'));
const result = {
  scenario,
  environment: environmentName,
  startedAt,
  revision: readRevision(),
  settings: scenarioSettings,
  dataset,
  areThresholdsPassed: k6ExitCode === 0,
  metrics: summariseK6Metrics(k6Summary),
  serviceSide: describeServiceSide(metricsBefore, metricsAfter),
};
const resultFile = join(resultsDirectory, resultName + '.json');
const baselineFile = join(suiteDirectory, 'baselines', environmentName, scenario + '.json');

writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n');
console.log(`\nResult: ${resultFile}`);

if (flags.includes('--save-baseline')) {
  if (k6ExitCode !== 0) {
    console.error('Not saved as a baseline: a threshold failed.');
    process.exit(1);
  }
  mkdirSync(dirname(baselineFile), { recursive: true });
  copyFileSync(resultFile, baselineFile);
  console.log(`Saved as the baseline: ${baselineFile}`);
  process.exit(0);
}

const regressions = compareWithBaseline(result.metrics, baselineFile);

if (regressions.length > 0)
  console.error(`\nWorse than the baseline by more than ${tolerance * 100}%: ${regressions.join(', ')}`);
process.exit(k6ExitCode !== 0 || regressions.length > 0 ? 1 : 0);
