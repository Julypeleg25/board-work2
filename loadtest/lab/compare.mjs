// Side-by-side summary of two lab campaigns (loadtest/lab/campaign.sh), e.g. triggers vs aggregator.
//   node loadtest/lab/compare.mjs [results dir] [label ...]   -> Markdown on stdout (two or more labels)
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [dir = 'loadtest/results', ...given] = process.argv.slice(2);
const labels = given.length ? given : ['triggers', 'aggregator'];
const results = resolve(dir);
const files = await readdir(results);
const json = async (name) => JSON.parse(await readFile(join(results, name), 'utf8')).valueOf();
const optional = async (name) => (files.includes(name) ? json(name) : null);
const round = (value, digits = 0) => (value == null || Number.isNaN(value) ? '-' : Number(value).toFixed(digits));
const percentile = (values, fraction) => {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
};

async function runsOf(label) {
  const runs = [];
  for (const file of files.filter((name) => name.startsWith(`${label}-`) && name.endsWith('.manifest.json'))) {
    const base = file.replace('.manifest.json', '');
    const manifest = await json(file);
    const summary = await optional(`${base}.json`);
    const delta = await optional(`${base}.pgdelta.json`);
    const stats = files.includes(`${base}.stats.csv`)
      ? (await readFile(join(results, `${base}.stats.csv`), 'utf8')).trim().split('\n').slice(1).map((line) => line.split(','))
      : [];
    const cpu = (match) => {
      const values = stats.filter((row) => match(row[1])).map((row) => Number(row[2]));
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    };
    const mode = base.slice(label.length + 1).split('-')[0];
    runs.push({
      key: `${mode}/${manifest.name.replace(/^.*-after-/, '')}`,
      mode,
      manifest,
      metrics: summary?.metrics ?? {},
      seconds: delta ? (Date.parse(delta.after.observedAt) - Date.parse(delta.before.observedAt)) / 1000 : null,
      walBytes: delta ? Number(delta.after.wal?.wal_bytes) - Number(delta.before.wal?.wal_bytes) : null,
      dbCpu: cpu((name) => name.includes('cluster-primary')),
      podCpu: cpu((name) => name.includes('herd-api')),
    });
  }
  return new Map(runs.map((run) => [run.key, run]));
}

const campaigns = await Promise.all(labels.map(runsOf));
const keys = [...new Set(campaigns.flatMap((runs) => [...runs.keys()]))].sort();
const value = (run, metric, stat) => run?.metrics[metric]?.values?.[stat];
const pair = (key, read, digits = 0) => campaigns.map((runs) => round(read(runs.get(key)), digits)).join(' / ');

console.log(`# ${labels.join(' vs ')}\n\nEvery cell is \`${labels.join(' / ')}\`.\n`);
console.log('## Client-visible results\n');
console.log('| run | status | boards painted | first paint ms (median) | first paint ms (p95) | change-to-board ms (median) | (p95) | (max) | probes | missed | stale events |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const key of keys)
  console.log(
    `| ${key} | ${campaigns.map((runs) => runs.get(key)?.manifest.status ?? '-').join(' / ')} | ${pair(key, (run) => value(run, 'boards_painted', 'count'))} | ${pair(key, (run) => value(run, 'board_first_paint_ms', 'med'))} | ${pair(key, (run) => value(run, 'board_first_paint_ms', 'p(95)'))} | ${pair(key, (run) => value(run, 'probe_board_refresh_ms', 'med'))} | ${pair(key, (run) => value(run, 'probe_board_refresh_ms', 'p(95)'))} | ${pair(key, (run) => value(run, 'probe_board_refresh_ms', 'max'))} | ${pair(key, (run) => value(run, 'probe_board_refresh_ms', 'count'))} | ${pair(key, (run) => value(run, 'probe_missed', 'count'))} | ${pair(key, (run) => value(run, 'board_stale_events', 'count'))} |`,
  );

console.log('\n## Database and pods\n');
console.log('| run | primary CPU % (mean) | pods CPU % (mean, per pod) | WAL MB per minute | item feed ms (median) | (p95) |');
console.log('|---|---|---|---|---|---|');
for (const key of keys)
  console.log(
    `| ${key} | ${pair(key, (run) => run?.dbCpu, 1)} | ${pair(key, (run) => run?.podCpu, 1)} | ${pair(key, (run) => (run?.walBytes && run.seconds ? run.walBytes / 1048576 / (run.seconds / 60) : null), 1)} | ${pair(key, (run) => value(run, 'probe_feed_ms', 'med'))} | ${pair(key, (run) => value(run, 'probe_feed_ms', 'p(95)'))} |`,
  );

console.log('\n## Source write transactions (replicator, BEGIN to COMMIT, ms)\n');
console.log('| mode | stream | transactions | median | p95 | p99 | max |');
console.log('|---|---|---|---|---|---|---|');
for (const mode of ['normal', 'x10', 'bulk']) {
  const samples = await Promise.all(
    labels.map(async (label) => (await optional(`${label}-${mode}.replicator-tx.json`))?.tx ?? []),
  );
  const streams = ['(all)', ...new Set(samples.flat().map((sample) => sample.stream))].sort();
  for (const stream of streams) {
    const picked = samples.map((campaign) =>
      campaign.filter((sample) => sample.ok && (stream === '(all)' || sample.stream === stream)).map((sample) => sample.txMs),
    );
    const cell = (read, digits = 1) => picked.map((values) => round(read(values), digits)).join(' / ');
    console.log(
      `| ${mode} | ${stream} | ${picked.map((values) => values.length).join(' / ')} | ${cell((v) => percentile(v, 0.5))} | ${cell((v) => percentile(v, 0.95))} | ${cell((v) => percentile(v, 0.99))} | ${cell((v) => (v.length ? Math.max(...v) : null))} |`,
    );
  }
}

for (const label of labels) {
  for (const mode of ['normal', 'x10', 'bulk']) {
    const status = await optional(`${label}-${mode}.aggregator.json`);
    if (!status) continue;
    console.log(`\n## Aggregator counters after ${label}/${mode} (cumulative since the aggregator started)\n`);
    console.log('| entity | batches | monitor rows | eagles examined | flat rows written | change-log rows | errors | busy s | lag rows |');
    console.log('|---|---|---|---|---|---|---|---|---|');
    for (const [entity, stats] of Object.entries(status.aggregators))
      console.log(
        `| ${entity} | ${stats.batches} | ${stats.monitorRows} | ${stats.eaglesExamined} | ${stats.flatRowsWritten} | ${stats.changeLogRows} | ${stats.errors} | ${round(stats.busyMs / 1000, 1)} | ${status.lag[entity] ?? '-'} |`,
      );
  }
}
