import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { applyBoardDelta as applyInK6 } from '../k6/lib/board-delta.js';
const require = createRequire(import.meta.url);
const { applyBoardDelta, diffBoardResults } = require('../../packages/contract/dist/index.js');

const group = (id, eagleIds, childIds = []) => ({
  id,
  parentId: '',
  depth: 0,
  option: 'CLAN',
  key: id,
  eagleCount: eagleIds.length,
  fullEagleCount: eagleIds.length,
  childIds,
  eagleIds,
});
const board = (groups) => ({
  total: groups.reduce((sum, each) => sum + each.eagleIds.length, 0),
  limit: 10000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: groups.map((each) => each.id),
  groups: Object.fromEntries(groups.map((each) => [each.id, each])),
});

describe('the k6 copy of applyBoardDelta', () => {
  it('gives the same result as the contract implementation', () => {
    const ids = Array.from({ length: 400 }, (_unused, index) => `e${index}`);
    const previous = board([
      group('a', ids.slice(0, 200)),
      group('b', ids.slice(200, 300)),
      group('c', ids.slice(300)),
    ]);
    const next = board([
      group('a', ['n1', ...ids.slice(5, 120), ids[2], ...ids.slice(120, 200)]),
      group('c', [...ids.slice(300, 390), 'n2']),
      group('d', ids.slice(200, 260).reverse()),
    ]);
    const delta = JSON.parse(JSON.stringify(diffBoardResults(previous, next)));
    assert.deepEqual(applyInK6(previous, delta), next);
    assert.deepEqual(applyInK6(previous, delta), applyBoardDelta(previous, delta));
  });
});
