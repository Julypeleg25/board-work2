// Local retention experiments, never a production or four-pod load certification.
// Run after npm run typecheck: node tools/measure-resource-controls.cjs <output.json>
const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { performance, monitorEventLoopDelay, PerformanceObserver } = require('node:perf_hooks');
const v8 = require('node:v8');

async function measure(scenario) {
  const {
    EntityVersionSubscriptionRegistry,
  } = require('../packages/service/dist/eagles/entities/entity-version-subscriptions.js');
  const loop = monitorEventLoopDelay({ resolution: 10 });
  const pauses = [];
  const observer = new PerformanceObserver((list) =>
    pauses.push(...list.getEntries().map(({ duration }) => duration)),
  );
  observer.observe({ entryTypes: ['gc'] });
  loop.enable();
  global.gc();
  const baseline = process.memoryUsage();
  let peak = { ...baseline };
  const sample = () => {
    const memory = process.memoryUsage();
    for (const key of Object.keys(peak)) peak[key] = Math.max(peak[key], memory[key]);
  };
  const registry = new EntityVersionSubscriptionRegistry(
    { minGapMs: 1000, chunkSize: 1000, maxPerConnection: 60_000 },
    {
      onError: () => undefined,
      latestRequiredReadVisibility: () => undefined,
      areVersionReadsReady: () => false,
      readEntityVersions: async () => {
        throw new Error('admission-only experiment');
      },
    },
  );
  let rejected = 0;
  const durations = [];
  const clients = scenario === 'four-large-maps' ? 4 : 1000;
  const visibleIds = scenario === 'four-large-maps' ? 60_000 : 50;
  for (let client = 0; client < clients; client++) {
    const connection = {};
    registry.connect(connection, {
      queueChanges: () => undefined,
      discardPendingChangesForEntityIds: () => undefined,
      close: () => undefined,
    });
    const refs = Array.from({ length: visibleIds }, (_, index) => ({
      id: `item-${scenario === 'overlapping-windows' ? index : client * visibleIds + index}`,
      version: '0123456789abcdef0123456789abcdef',
    }));
    const started = performance.now();
    try {
      // Exercise the supported wire-sized mutation batches rather than staging 60k in one call.
      for (let start = 0; start < refs.length; start += 5000) {
        registry.updateSubscribedEntityIds(connection, refs.slice(start, start + 5000), []);
      }
    } catch {
      rejected++;
    }
    durations.push(performance.now() - started);
    sample();
    if (client % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  }
  global.gc();
  sample();
  const retained = process.memoryUsage();
  const edges = registry.subscriptionEdges;
  registry.dispose();
  await new Promise((resolve) => setTimeout(resolve, 20));
  global.gc();
  const afterClose = process.memoryUsage();
  await new Promise((resolve) => setTimeout(resolve, 20));
  durations.sort((leftDuration, rightDuration) => leftDuration - rightDuration);
  const percentile = (values, quantile) =>
    values[Math.min(values.length - 1, Math.floor(values.length * quantile))] ?? 0;
  loop.disable();
  observer.disconnect();
  return {
    scenario,
    clients,
    attemptedWatchersPerClient: visibleIds,
    savedMapIdsPerClient: scenario === 'saved-maps-small-visible-sets' ? 60_000 : undefined,
    node: process.version,
    heapCeilingBytes: v8.getHeapStatistics().heap_size_limit,
    activeQueryCount: 0,
    cachedResultBytes: 0,
    selectionIds: 0,
    socketBufferedBytes: 0,
    baseline,
    sampledPeak: peak,
    retained,
    afterClose,
    admittedWatcherEdges: edges,
    watcherEdgesAfterClose: registry.subscriptionEdges,
    refusedClients: rejected,
    admissionMs: {
      p50: percentile(durations, 0.5),
      p95: percentile(durations, 0.95),
      p99: percentile(durations, 0.99),
      max: durations.at(-1),
    },
    gcPauseMs: { count: pauses.length, max: Math.max(0, ...pauses) },
    eventLoopDelayMs: { p99: loop.percentile(99) / 1e6, max: loop.max / 1e6 },
  };
}

if (process.argv[2] === '--case') {
  measure(process.argv[3]).then((result) => console.log(JSON.stringify(result)));
} else {
  const report = {
    measuredAt: new Date().toISOString(),
    scope:
      'Separate host Node processes with 350 MiB V8 old-space. Sampled peaks, not continuous maxima. No cgroup CPU/RSS limit, DB, sockets, boards, freshness or real client UI. Saved-map scenario models only the proposed visible watch set; saved map objects are not allocated. This does not prove the UI implements that model.',
    targetPerPod: { cpuMillicores: 200, memoryBytes: 500 * 1024 * 1024 },
    outcomes: [
      'disjoint-windows',
      'overlapping-windows',
      'saved-maps-small-visible-sets',
      'four-large-maps',
    ].map((scenario) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ['--expose-gc', '--max-old-space-size=350', __filename, '--case', scenario],
          { encoding: 'utf8' },
        ),
      ),
    ),
  };
  if (!process.argv[2]) throw new Error('Supply an output JSON path');
  writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');
  console.log(
    JSON.stringify(
      report.outcomes.map(({ scenario, admittedWatcherEdges, refusedClients }) => ({
        scenario,
        admittedWatcherEdges,
        refusedClients,
      })),
    ),
  );
}
