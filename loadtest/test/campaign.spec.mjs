import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { boardSpec } from '../k6/lib/catalog.js';
import { HERD_DOCUMENTS } from '../k6/lib/herd-documents.js';
const require = createRequire(import.meta.url);
const { boardQueryInputSchema } = require('../../packages/service/dist/api/graphql/graphql-input.schemas');
const { buildSchema, parse, validate } = require('graphql');
const SERVICE_SDL = new URL('../../packages/service/src/api/graphql/schema.graphql', import.meta.url);
import { plan, scenarios } from '../scenarios.mjs';
import { memoryMiB, metricsUrl } from '../lib/sampling.mjs';
import { counterDelta, eligibleResult, histogramP95Bound, parseMetrics } from '../lib/results.mjs';

describe('campaign evidence contracts', () => {
  it('generates supported workload groupings under the actual built query contract', () => {
    const pool = [{ key: 'fixture', size: 1, selection: { eagleIds: ['1'] } }];
    for (let station = 0; station < 1000; station++) {
      const spec = boardSpec(pool, station, 0, {
        seed: 7,
        grouping: 'two',
        sort: 'mix',
        filters: 'mix',
        limit: 500,
      });
      const query = {
        characterType: 'OPERATIONAL',
        selection: spec.selection,
        filters: spec.filters,
        groupBy: spec.groupBy,
        sort: spec.sort,
      };
      assert.equal(boardQueryInputSchema.safeParse(query).success, true);
    }
  });
  it('sends only operations and fields that the service schema has', () => {
    const schema = buildSchema(readFileSync(SERVICE_SDL, 'utf8'));
    for (const [name, document] of Object.entries(HERD_DOCUMENTS)) {
      assert.deepEqual(
        validate(schema, parse(document)).map((error) => error.message),
        [],
        name,
      );
    }
  });
  it('preserves all fifteen workloads and their actual planned denominators', () => {
    assert.equal(scenarios.length, 15);
    assert.equal(new Set(scenarios.map((item) => item.name)).size, 15);
    const runs = plan('after', 'floor', '.', {});
    assert.equal(runs.find((run) => run.name.startsWith('s05')).plannedBoards, 10_000);
    assert.equal(runs.find((run) => run.name.startsWith('s06')).plannedBoards, 15_000);
    assert.equal(runs.find((run) => run.name.startsWith('s15')).plannedBoards, 2000);
  });
  it('keeps memory fixed across floor/burst and gives realistic cases at least fifteen minutes', () => {
    for (const profile of ['floor', 'burst'])
      for (const run of plan('after', profile, '.', {})) {
        assert.equal(run.memoryMiB, 500);
        assert.equal(run.cpuLimit, profile === 'floor' ? 0.2 : 0);
        assert.equal(run.durationS, run.soak ? 900 : 90);
      }
    assert.equal(plan('before', 'floor', '^s(01|02|03|04|13)-', {}).length, 5);
    assert.throws(() => plan('unknown', 'floor', '.', {}));
  });
  it('does not pass a censored, incomplete, wrong-resource or shortened run', () => {
    const expected = plan('after', 'floor', '^s04-', {})[0];
    const complete = {
      ...expected,
      expectedPods: 4,
      status: 'COMPLETED',
      opened: 5000,
      painted: 5000,
      loadStartedAt: '2026-11-18T00:00:00Z',
      loadEndedAt: '2026-11-18T00:15:00Z',
    };
    assert.equal(eligibleResult(undefined, expected), 'NOT MEASURED');
    assert.equal(eligibleResult(complete, expected), 'COMPLETED');
    assert.equal(eligibleResult({ ...complete, status: 'RUNNING' }, expected), 'CENSORED');
    assert.equal(eligibleResult({ ...complete, painted: 4999 }, expected), 'INCOMPLETE');
    assert.equal(eligibleResult({ ...complete, expectedPods: 2 }, expected), 'WRONG RESOURCES');
    assert.equal(eligibleResult({ ...complete, loadEndedAt: '2026-11-18T00:01:00Z' }, expected), 'SHORT RUN');
    assert.equal(plan('after', 'floor', '^s04-', { DURATION_S: '10' })[0].acceptanceEligible, false);
  });
  it('uses binary memory units and published loopback ports', () => {
    assert.equal(memoryMiB('1.5GiB / 4GiB'), 1536);
    assert.equal(memoryMiB('512KiB / 500MiB'), 0.5);
    assert.throws(() => memoryMiB('unknown'));
    assert.equal(
      metricsUrl({ name: '/pod', ports: { '3000/tcp': [{ HostIp: '127.0.0.1', HostPort: '43123' }] } }),
      'http://127.0.0.1:43123/metrics',
    );
    assert.throws(() => metricsUrl({ name: '/pod' }));
  });
  it('parses escaped labels and does not hide counter resets', () => {
    const parsed = parseMetrics('example{reason="a\\"b,c"} 5\n# ignored\n');
    assert.equal(parsed[0].labels.reason, 'a"b,c');
    assert.equal(counterDelta('count{a="1"} 9', 'count{a="1"} 11', 'count'), 2);
    assert.equal(counterDelta('count{a="1"} 9', 'count{a="1"} 1', 'count'), null);
    assert.equal(counterDelta('', '', 'count'), null);
  });
  it('reports histogram upper bounds, unavailable samples and overflow honestly', () => {
    const snapshot = (small, medium, count) =>
      `latency_bucket{outcome="ok",le="0.1"} ${small}\nlatency_bucket{outcome="ok",le="0.5"} ${medium}\nlatency_bucket{outcome="ok",le="+Inf"} ${count}\nlatency_count{outcome="ok"} ${count}`;
    assert.equal(histogramP95Bound(snapshot(10, 100, 100), snapshot(11, 110, 110), 'latency'), 0.5);
    assert.equal(histogramP95Bound(snapshot(10, 100, 100), snapshot(11, 109, 110), 'latency'), Infinity);
    assert.equal(histogramP95Bound('', '', 'latency'), null);
    assert.equal(histogramP95Bound(snapshot(10, 100, 100), snapshot(1, 2, 2), 'latency'), null);
  });
});
