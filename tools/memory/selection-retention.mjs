import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

// Local bounded heap probe: no database, source writes or network access.
if (typeof global.gc !== 'function') throw new Error('Run this probe with node --expose-gc');
const require = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const { SelectedItemsStore } = require('./dist/shared-queries/selected-items-store.js');
const { selectionSchema } = require('@herd/contract');
const output = resolve(
  process.argv[2] ?? fileURLToPath(new URL('../../loadtest/results/selection-retention.json', import.meta.url)),
);
const IDENTIFIERS_PER_PROFILE = 10_000;
const SAMPLE_COUNT = 3;
const PROBE_RETENTION_ALLOWANCE_BYTES = 64 * 1024 * 1024;
const IDENTIFIER_SUFFIX_DIGITS = 6;
const IDENTIFIER_CODE_UNITS = 64;

const runProfile = (character) => {
  global.gc();
  const heapBefore = process.memoryUsage().heapUsed;
  let input = selectionSchema.parse({
    presetIds: Array.from(
      { length: IDENTIFIERS_PER_PROFILE },
      (_unused, index) =>
        character.repeat(IDENTIFIER_CODE_UNITS - IDENTIFIER_SUFFIX_DIGITS) +
        String(index).padStart(IDENTIFIER_SUFFIX_DIGITS, '0'),
    ),
  });
  // Counterfactual accounting formula from the pre-cleanup code, not an old-binary timing measurement.
  const legacyOneByteEstimate =
    64 + input.presetIds.reduce((total, id) => total + 2 * (24 + id.length) + 16, 0);
  const store = new SelectedItemsStore(PROBE_RETENTION_ALLOWANCE_BYTES);
  const holder = {};
  const started = performance.now();
  const lease = store.hold(holder, input);
  const holdMs = performance.now() - started;
  input = undefined;
  global.gc();
  const heapDelta = process.memoryUsage().heapUsed - heapBefore;
  const correctedEstimate = store.stats().bytes;
  store.release(holder, lease.selection);
  if (store.stats().bytes !== 0) throw new Error('Probe selection ownership did not drain');
  return { legacyOneByteEstimate, correctedEstimate, heapDelta, holdMs };
};

const profiles = {};
for (const [name, character] of [
  ['ascii', 'p'],
  ['unicodeBmp', String.fromCodePoint(0x4e00)],
]) {
  profiles[name] = Array.from({ length: SAMPLE_COUNT }, () => runProfile(character));
}
const report = {
  description:
    'Synthetic local Node heap samples for 10000 max-length preset identifiers; all holders released.',
  caveat:
    'Heap deltas depend on V8 string sharing, GC and allocator noise. Header weights are estimates, not a hard process-memory bound. No production capacity claim.',
  node: process.version,
  identifiersPerProfile: IDENTIFIERS_PER_PROFILE,
  profiles,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
