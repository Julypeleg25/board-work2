import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan } from './scenarios.mjs';
import { counterDelta, eligibleResult, heapTroughs, histogramP95Bound, peak } from './lib/results.mjs';
import { failureCases } from './lib/failures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const input = resolve(arg('--results', join(here, 'results')));
const output = resolve(arg('--out', join(here, '../../docs/perf/2026-11-18-full-matrix-4x200m.md')));
const campaign = arg('--campaign', null);
const files = await readdir(input);
const manifests = await Promise.all(
  files
    .filter((file) => file.endsWith('.manifest.json'))
    .map(async (file) => ({ file, ...JSON.parse(await readFile(join(input, file), 'utf8')) })),
);
if (manifests.length && !campaign)
  throw new Error(
    'Specify --campaign to prevent mixing unrelated source revisions or selecting only passing attempts',
  );
const measured = manifests.filter((manifest) => manifest.campaignId === campaign);
const lines = [
  '# Four-replica load campaign — 2026-11-18',
  '',
  '**Verdict: NOT READY.** A complete passing matrix and production acceptance are required; missing results are NOT MEASURED.',
  '',
  `Campaign: ${campaign ?? 'not executed'}. Requested target: 4 pods, 200m CPU floor and 500 MiB per pod.`,
  'Floor: a 0.2 CPU cap per pod. Burst: no CPU cap, retaining the user-specified 500 MiB memory limit. Node old space: 350 MiB.',
  'Proposed screening SLOs: first paint p95 <5,000 ms; change/write-request-to-update p95 <2,000 ms; 100% planned boards painted; zero nominal errors/OOM/restarts; floor RSS below 425 MiB.',
  'These thresholds are proposals, not a claimed product/DBA approval. The source-write p95 budget remains unknown.',
  '',
  '## Environment and provenance',
  '',
  measured.length
    ? `Measured source revisions: ${[...new Set(measured.map((run) => run.revision))].join(', ')}.`
    : 'No run artifacts were available for the selected campaign.',
  ...[...new Set(measured.map((run) => JSON.stringify(run.vm)))].map((vm) => `Docker host resources: ${vm}.`),
  ...[...new Set(measured.map((run) => JSON.stringify(run.dataset)))].map(
    (dataset) => `Dataset counts and relation sizes: ${dataset}.`,
  ),
  'Campaign results require successful runs with recorded host resources.',
  '',
  '## Scenario results',
  '',
  '| Profile/system/scenario | State | Painted/planned (opened) | Paint p50/p95/p99/max ms (n) | Change p50/p95 ms (n) | Errors / STALE / UNKNOWN_SELECTION | Source write p95 upper bound ms |',
  '|---|---|---|---|---|---|---|',
];
const resourceRows = [];
const databaseRows = [];
let completed = 0;
for (const profile of ['floor', 'burst'])
  for (const system of ['after', 'before']) {
    const filter = system === 'after' ? '.' : '^s(01|02|03|04|13)-';
    for (const expected of plan(system, profile, filter, { PERF_MEMORY_MIB: '500' })) {
      const run = measured
        .filter(
          (item) =>
            !item.failureCase &&
            item.profile === profile &&
            item.system === system &&
            item.name.endsWith(expected.name),
        )
        .sort((leftRun, rightRun) => rightRun.startedAt.localeCompare(leftRun.startedAt))[0];
      const state = eligibleResult(run, expected);
      if (state === 'COMPLETED') completed += 1;
      const out = run ? join(input, run.file.replace(/\.manifest\.json$/, '')) : null;
      const summary = out ? await optional(`${out}.json`) : null;
      const metrics = summary?.metrics ?? {};
      const value = (name, key = 'count') => metrics[name]?.values?.[key];
      const paint = ['med', 'p(95)', 'p(99)', 'max']
        .map((key) => number(value('board_first_paint_ms', key)))
        .join(' / ');
      const change = ['med', 'p(95)'].map((key) => number(value('probe_board_refresh_ms', key))).join(' / ');
      const errors = summary
        ? [
            'board_errors',
            'socket_errors',
            'details_errors',
            'map_errors',
            'search_errors',
            'options_errors',
            'probe_missed',
            'probe_write_errors',
          ].reduce((sum, name) => sum + (value(name) ?? 0), 0)
        : null;
      const writer = out ? await ndjson(`${out}.replicator-metrics.ndjson`) : [];
      const sourceP95 =
        writer.length > 1
          ? histogramP95Bound(
              writer[0].metrics,
              writer.at(-1).metrics,
              'replicator_source_transaction_seconds',
              (labels) => labels.outcome === 'ok',
            )
          : null;
      lines.push(
        `| ${profile}/${system}/${expected.name} | ${state} | ${number(value('boards_painted'))}/${expected.plannedBoards} (${number(value('boards_opened'))}) | ${paint} (n=${number(value('board_first_paint_ms', 'count'))}) | ${change} (n=${number(value('probe_board_refresh_ms', 'count'))}) | ${number(errors)} / ${number(value('board_stale_events'))} / ${number(value('unknown_selection_errors'))} | ${number(sourceP95 === null ? null : sourceP95 * 1000)} |`,
      );
      if (!out) continue;
      const pgDelta = await optional(`${out}.pgdelta.json`);
      const elapsed = pgDelta
        ? (Date.parse(pgDelta.after.observedAt) - Date.parse(pgDelta.before.observedAt)) / 1000
        : 0;
      const delta = (section, key) =>
        pgDelta ? difference(pgDelta.before[section]?.[key], pgDelta.after[section]?.[key]) : null;
      const commits = delta('database', 'xact_commit');
      const writerSeconds =
        writer.length > 1 ? (Date.parse(writer.at(-1).at) - Date.parse(writer[0].at)) / 1000 : 0;
      const txs =
        writer.length > 1
          ? counterDelta(writer[0].metrics, writer.at(-1).metrics, 'replicator_transactions_total')
          : null;
      const writerErrors =
        writer.length > 1
          ? counterDelta(writer[0].metrics, writer.at(-1).metrics, 'replicator_errors_total')
          : null;
      databaseRows.push(
        `| ${profile}/${system}/${expected.name} | ${number(elapsed > 0 && commits !== null ? commits / elapsed : null)} | ${number(delta('database', 'temp_bytes'))} | ${number(delta('wal', 'wal_bytes'))} | ${number(writerSeconds > 0 && txs !== null ? txs / writerSeconds : null)} | ${number(writerErrors)} |`,
      );
      const statRows = (await text(`${out}.stats.csv`))
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .filter(Boolean)
        .map((row) => row.split(','));
      for (const pod of run.beforePods ?? []) {
        const podName = pod.name.replace(/^\//, '');
        const samples = await ndjson(`${out}.${podName}.metrics.ndjson`);
        const rss = peak(samples, 'eagles_bff_process_peak_rss_bytes');
        const cpu = statRows.filter((row) => row[1] === podName).map((row) => Number(row[2]));
        const dockerMemory = statRows.filter((row) => row[1] === podName).map((row) => Number(row[3]));
        const troughs = heapTroughs(samples);
        const gc =
          samples.length > 1
            ? histogramP95Bound(samples[0].metrics, samples.at(-1).metrics, 'nodejs_gc_duration_seconds')
            : null;
        const after = run.afterPods?.find((item) => item.name === pod.name);
        const restarts = after ? after.restarts - pod.restarts : null;
        resourceRows.push(
          `| ${profile}/${system}/${expected.name} | ${podName} | ${number(cpu.length ? Math.max(...cpu) : null)} | ${number(rss === null ? null : rss / 1048576)} | ${number(dockerMemory.length ? Math.max(...dockerMemory) : null)} | ${number(peak(samples, 'nodejs_heap_size_used_bytes') === null ? null : peak(samples, 'nodejs_heap_size_used_bytes') / 1048576)} | ${troughs ? troughs.map(number).join(' / ') : 'NOT MEASURED'} | ${number(gc === null ? null : gc * 1000)} | ${number(peak(samples, 'eagles_bff_open_websocket_connections'))} | ${after ? String(after.state.OOMKilled) : 'NOT MEASURED'} / ${number(restarts)} |`,
        );
      }
    }
  }
lines.push(
  '',
  `Complete eligible nominal runs: ${completed}/40. Percentiles above always retain the planned/opened/painted denominator.`,
  '',
  '## PostgreSQL and source writer',
  '',
  '| Run | PG commits/s (all applications) | Temp bytes delta | WAL bytes delta | Writer transactions/s | Writer errors delta |',
  '|---|---|---|---|---|---|',
  ...databaseRows,
  '',
  '## Per-pod resources',
  '',
  '| Run | Pod | CPU sampled max % (100%=1 core) | OS peak RSS MiB | Cgroup sampled max MiB | Heap sampled max MiB | Heap troughs in final 80% MiB | GC p95 upper bound ms | Sockets sampled max | OOM / automatic restart delta |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...resourceRows,
  '',
  'Missing baseline process gauges remain NOT MEASURED; Docker memory is a sampled cgroup value, not a substitute for exact process RSS. Inspect started-at changes as well as automatic restart counts. Heap troughs are drift evidence requiring review, not proof of no leaks.',
  '',
  '## Failure cases under load',
  '',
  '| Profile/case | State | Evidence |',
  '|---|---|---|',
);
for (const profile of ['floor', 'burst'])
  for (const name of failureCases) {
    const run = measured
      .filter((item) => item.profile === profile && item.failureCase === name)
      .sort((leftRun, rightRun) => rightRun.startedAt.localeCompare(leftRun.startedAt))[0];
    lines.push(
      `| ${profile}/${name} | ${run?.status ?? 'NOT MEASURED'} | ${run ? `${run.name}.failure.json; ${run.name}.real-client.json` : 'No execution artifact'} |`,
    );
  }
lines.push(
  '',
  'Recovery probes use the real client library for one targeted board/ROW viewport. k6 traffic does not reconnect automatically; a passing probe does not certify population-wide recovery.',
  '',
  '## Bottlenecks, comparisons and release gates',
  '',
  '- A capacity knee, sustainable stations per pod, and required replica count are NOT MEASURED until the matrix completes with agreed SLOs. No extrapolation from one small passing case.',
  '- Before/after rows use the same pod count and resource profiles. Compare only completed cases with equal limits/catalogs; counts alone do not prove representative physical size or skew.',
  '- Inspect per-pod metrics files for lane/pool waits, admission, evaluations, coalescing, selection budgets, GC, event-loop delay and repair/feed state. Inspect PG snapshots/deltas, statement snapshots and writer histograms; missing instrumentation is a gate.',
  '- PostgreSQL connection ceiling in the single-primary after lab: 4 × (10 read/shared-primary + 1 feed + 3 repair) = 56, plus writer (6), injector (2), sampler and administration. Production read-VIP/write-VIP split and the historical 34/9 snapshot require SRE validation.',
  '- Source-write p95 acceptance remains BLOCKED without the DBA budget. Histogram values are bucket upper bounds, not exact p95 samples.',
  '- Private deployment/auth/roles, Kubernetes request/limit behavior, Patroni promotion, representative SQL parity/plans and independent sign-off remain BLOCKED/NOT MEASURED until supplied and executed.',
  '- R02 retains its total writer-budget gate. R15 remains outside the earlier web-edit scope pending explicit resolution. The preceding remediation report records code fixes and local regression evidence separately.',
  '',
);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, lines.join('\n'));
console.log(output);

function number(value) {
  return value === null || value === undefined
    ? 'NOT MEASURED'
    : Number.isFinite(value)
      ? Number(value.toFixed(2)).toString()
      : '> largest finite bucket';
}
function difference(before, after) {
  return typeof before === 'number' && typeof after === 'number' && after >= before ? after - before : null;
}
async function optional(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
async function text(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}
async function ndjson(path) {
  return (await text(path))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
