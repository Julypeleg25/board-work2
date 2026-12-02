import '@angular/compiler';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { createHash } from 'node:crypto';

const require = createRequire(resolve('packages/client/package.json'));
const baselineHead = '174aafbd20e68b97c87a1b63edede73e4d4a895a';
const bundleHashes = {};
const loadModule = (name, baseline = false, directory = 'eagle-views') => {
  const path = `packages/client/src/${directory}/${name}.ts`;
  const source = baseline
    ? execFileSync('git', ['show', `${baselineHead}:herd-board/${path}`], { encoding: 'utf8' })
    : undefined;
  const output = buildSync({
    ...(baseline
      ? { stdin: { contents: source, loader: 'ts', resolveDir: resolve(`packages/client/src/${directory}`) } }
      : { entryPoints: [path] }),
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'cjs',
    write: false,
  }).outputFiles[0].text;
  bundleHashes[`${baseline ? 'baseline' : 'candidate'}:${path}`] = createHash('sha256')
    .update(output)
    .digest('hex');
  const module = { exports: {} };
  // Both candidates use the same local dependencies; baseline entry implementations come from recorded Git source.
  // NgRx's feature discovery compares Object.prototype identity. Keep both source variants in the
  // dependency realm so generated nested selectors exist, while isolating module-local names.
  const evaluate = runInThisContext(`(function(require,module,exports) {\n${output}\n})`, { filename: path });
  evaluate(require, module, module.exports);
  return module.exports;
};
const candidateState = loadModule('eagle-views.state');
const { EagleVersionSubscriptionSync } = loadModule('eagle-version-subscriptions');
const beforeState = loadModule('eagle-views.state', true);
const beforeSync = loadModule('eagle-interest-sync', true).EagleInterestSync;
const beforeMap = loadModule('map-visibility.state', true, 'map');
const afterMap = loadModule('map-visibility.state', false, 'map');
const ids = Array.from({ length: 60_000 }, (_, index) => String(10_000_000_000_000 + index));
const wanted = new Map([['MAP', new Set(ids)]]);
const run = async (state, Sync, mapSelectors, subscriptionMethod, versionField = 'version') => {
  // Populate through each real reducer so both representations use their own normal runtime objects.
  const cache = state.eagleViewsFeature.reducer(
    state.initialEagleViewsState,
    state.EagleViewsActions.viewsReceived({
      views: ids.map((eagleId) => ({
        eagleId,
        view: 'MAP',
        [versionField]: 't',
        data: { longitude: 35, latitude: 32, huntStatus: 'FULL' },
      })),
    }),
  );
  let admitted = 0;
  const sync = new Sync(
    {
      fetchEagles: () => new Promise(() => undefined),
      [subscriptionMethod]: async (add, remove) => {
        admitted += add.length - remove.length;
        return admitted;
      },
    },
    () => undefined,
  );
  sync.update(wanted, cache);
  for (let step = 0; admitted < ids.length && step < 1000; step++) await Promise.resolve();
  if (admitted !== ids.length) throw new Error('initial subscriptions did not finish before measurement');
  await Promise.resolve();
  const viewport = { eagleIds: ids, total: ids.length, capped: false, capacity: 'available' };
  const absence = {};
  try {
    return ['version-change', 'fetched-content'].flatMap((mode) =>
      [1, 100, 1000].map((count) => {
        const action =
          mode === 'version-change'
            ? state.EagleViewsActions.changesReceived({
                changes: ids
                  .slice(0, count)
                  .map((eagleId) => ({ eagleId, view: 'MAP', [versionField]: 'new' })),
              })
            : state.EagleViewsActions.viewsReceived({
                views: ids.slice(0, count).map((eagleId) => ({
                  eagleId,
                  view: 'MAP',
                  [versionField]: 'new',
                  data: { longitude: 36, latitude: 32, huntStatus: 'FULL' },
                })),
              });
        const samples = [];
        for (let repeat = 0; repeat < 7; repeat++) {
          // Alternate actual displayed content so warmed fetch samples still rebuild the render array.
          const iterationAction =
            mode === 'fetched-content'
              ? state.EagleViewsActions.viewsReceived({
                  views: ids.slice(0, count).map((eagleId) => ({
                    eagleId,
                    view: 'MAP',
                    [versionField]: `new${repeat}`,
                    data: { longitude: 36 + (repeat % 2), latitude: 32, huntStatus: 'FULL' },
                  })),
                })
              : action;
          const start = performance.now();
          const next = state.eagleViewsFeature.reducer(cache, iterationAction);
          const reduced = performance.now();
          sync.update(wanted, next);
          const reconciled = performance.now();
          mapSelectors.selectMapDataCoverage.projector(viewport, next.MAP, absence);
          mapSelectors.selectMapFeatures.projector(viewport, next.MAP, absence);
          const end = performance.now();
          // First two passes warm up the exact action and bucket shapes; retain all measured samples.
          samples.push({
            reducerMs: reduced - start,
            reconciliationMs: reconciled - reduced,
            mapSelectorsMs: end - reconciled,
            totalMs: end - start,
            warmup: repeat < 2,
          });
        }
        const median = (field) =>
          samples
            .filter((sample) => !sample.warmup)
            .map((sample) => sample[field])
            .sort((leftSample, rightSample) => leftSample - rightSample)[2];
        return {
          mode,
          changed: count,
          reducerMedianMs: median('reducerMs'),
          reconciliationMedianMs: median('reconciliationMs'),
          mapSelectorsMedianMs: median('mapSelectorsMs'),
          totalMedianMs: median('totalMs'),
          samples,
        };
      }),
    );
  } finally {
    sync.dispose();
  }
};
const report = {
  measuredAt: new Date().toISOString(),
  bundleHashes,
  baselineHead,
  population: ids.length,
  node: process.version,
  provenance:
    'Same-process synthetic Node comparison, five warm samples after two warmups; no browser, GC, heap or production capacity claim.',
  before: await run(beforeState, beforeSync, beforeMap, 'setInterest', 'token'),
  after: await run(
    candidateState,
    EagleVersionSubscriptionSync,
    afterMap,
    'updateEntityVersionSubscriptions',
  ),
};
writeFileSync(
  new URL('../loadtest/results/view-cache-comparison.json', import.meta.url),
  JSON.stringify(report, null, 2) + '\n',
);
console.log(
  JSON.stringify(
    {
      before: report.before.map(({ samples, ...row }) => row),
      after: report.after.map(({ samples, ...row }) => row),
    },
    null,
    2,
  ),
);
