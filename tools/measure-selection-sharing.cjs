// Run after typecheck with node --expose-gc --max-old-space-size=350 <script> <output.json>.
const { writeFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { SelectedItemsStore } = require('../packages/service/dist/shared-queries/selected-items-store.js');
if (!global.gc || !process.argv[2]) throw new Error('Supply --expose-gc and an output JSON path');
global.gc();
const before = process.memoryUsage();
const store = new SelectedItemsStore(64 * 1024 * 1024);
const wire = JSON.stringify({ foxIds: Array.from({ length: 1700 }, (_, index) => String(index)) });
const sockets = Array.from({ length: 1000 }, () => ({}));
let canonical;
let identical = true;
let peakRss = before.rss;
let peakHeap = before.heapUsed;
const started = performance.now();
for (const socket of sockets) {
  const { handle } = store.define(socket, JSON.parse(wire));
  const shared = store.resolve(socket, handle).selection;
  canonical ??= shared;
  identical &&= shared === canonical;
  const memory = process.memoryUsage();
  peakRss = Math.max(peakRss, memory.rss);
  peakHeap = Math.max(peakHeap, memory.heapUsed);
}
const elapsedMs = performance.now() - started;
global.gc();
const retained = process.memoryUsage();
const admitted = store.stats();
for (const socket of sockets) store.release(socket);
canonical = undefined;
global.gc();
const report = {
  measuredAt: new Date().toISOString(),
  node: process.version,
  scope:
    'Local admission and reference identity experiment. Distinct parsed input for each socket; identical 1700-ID selections. Sampled peaks, no DB, live subscriptions, transport or cgroup limits.',
  sockets: sockets.length,
  idsPerSelection: 1700,
  identicalCanonicalValue: identical,
  before,
  sampledPeak: { rss: peakRss, heapUsed: peakHeap },
  retained,
  admitted,
  afterClose: store.stats(),
  memoryAfterClose: process.memoryUsage(),
  elapsedMs,
};
writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ identical, admitted, afterClose: report.afterClose }));
