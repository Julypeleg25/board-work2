// Run from herd-board after tsc: node --expose-gc tools/measure-entity-subscription-capacity.cjs
const {
  EntityVersionSubscriptionRegistry,
} = require('../packages/service/dist/eagles/entities/entity-version-subscriptions.js');
const { performance } = require('node:perf_hooks');
const { writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
if (process.argv[2] === '--case') {
  if (!global.gc) throw new Error('run with --expose-gc');
  const [population, mapLimit] = process.argv.slice(3).map(Number);
  global.gc();
  const before = process.memoryUsage().heapUsed;
  const exercise = () => {
    const registry = new EntityVersionSubscriptionRegistry(
      {
        minGapMs: 1000,
        chunkSize: 1000,
        maxPerConnection: mapLimit,
      },
      {
        onError: () => undefined,
        areVersionReadsReady: () => false,
        latestRequiredReadVisibility: () => undefined,
        readEntityVersions: async () => {
          throw new Error('admission-only measurement');
        },
      },
    );
    const socket = {};
    registry.connect(socket, {
      queueChanges: () => undefined,
      discardPendingChangesForEntityIds: () => undefined,
      close: () => undefined,
    });
    const add = JSON.parse(
      JSON.stringify(
        Array.from({ length: population }, (_, id) => ({
          id: String(10_000_000_000_000 + id),
          version: id.toString(16).padStart(32, '0'),
        })),
      ),
    );
    const started = performance.now();
    let refused;
    try {
      registry.updateSubscribedEntityIds(socket, add, []);
    } catch (error) {
      refused = error.constructor.name;
    }
    return {
      registry,
      refused,
      admissionMs: performance.now() - started,
      sampledHeapDeltaBeforeGc: process.memoryUsage().heapUsed - before,
    };
  };
  const { registry, ...measurements } = exercise();
  // Input arrays are out of scope; each scenario has its own process. Version refresh work remains pending.
  global.gc();
  const result = {
    population,
    configuredMapLimit: mapLimit,
    admittedEdges: registry.subscriptionEdges,
    ...measurements,
    sampledHeapDeltaAfterGc: process.memoryUsage().heapUsed - before,
  };
  registry.dispose();
  console.log(JSON.stringify(result));
} else {
  const cases = [
    [60_000, 60_000],
    [100_000, 60_000],
    [100_000, 100_000],
  ];
  const outcomes = cases.map((parameters) =>
    JSON.parse(
      execFileSync(process.execPath, ['--expose-gc', __filename, '--case', ...parameters.map(String)], {
        encoding: 'utf8',
      }),
    ),
  );
  const report = {
    measuredAt: new Date().toISOString(),
    node: process.version,
    scope:
      'One fresh process per scenario; one local admission sample with initial version refresh work pending. Sampled heap deltas are not peak allocation, RSS or a hard ownership bound. No database, version-throughput, browser or production concurrency acceptance. Subscription admission counts watched IDs and edges, not estimated bytes.',
    outcomes,
  };
  writeFileSync(
    resolve('../docs/code-quality-review/evidence/entity-subscription-capacity.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(JSON.stringify(outcomes, null, 2));
}
