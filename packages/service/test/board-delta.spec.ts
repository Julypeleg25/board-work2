import { describe, expect, it } from 'vitest';
import {
  applyBoardDelta,
  applyIdListPatch,
  diffBoardResults,
  diffIdLists,
  GroupOption,
  type BoardResult,
} from '@herd/contract';
import { IncrementalBoardState } from '../src/board/incremental/incremental-board-state';
import type { BoardMemberRow } from '../src/board/query/board-query.types';

const createRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let bits = seed;
  bits = Math.imul(bits ^ (bits >>> 15), bits | 1);
  bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);

  return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
};

describe('board deltas', () => {
  it('patches an id list through removals, insertions and moves', () => {
    const random = createRandom(3);

    for (let round = 0; round < 300; round += 1) {
      const previous = Array.from({ length: Math.floor(random() * 60) }, (_unused, index) => `e${index}`);
      const next = previous.filter(() => random() > 0.1);

      for (let added = 0; added < random() * 6; added += 1) {
        next.splice(Math.floor(random() * (next.length + 1)), 0, `n${round}-${added}`);
      }
      for (let moved = 0; moved < random() * 3 && next.length > 1; moved += 1) {
        const [id] = next.splice(Math.floor(random() * next.length), 1);
        next.splice(Math.floor(random() * (next.length + 1)), 0, id);
      }

      expect(applyIdListPatch(previous, diffIdLists(previous, next))).toEqual(next);
    }
  });

  it('names only what changed when one id moves in a long list', () => {
    const previous = Array.from({ length: 5000 }, (_unused, index) => `e${index}`);
    const next = [...previous];
    next.splice(4000, 0, ...next.splice(10, 1));

    expect(diffIdLists(previous, next)).toEqual({ remove: ['e10'], insert: [['e10', 'e4000']] });
    expect(diffIdLists(previous, previous)).toBeUndefined();
  });

  it('replays a sequence of board changes to the same result as a fresh snapshot', () => {
    const random = createRandom(5);
    const state = new IncrementalBoardState([GroupOption.CLAN, GroupOption.FANG], {
      field: 'GROVE_RANK',
      direction: 'DESC',
    });
    const row = (id: number): BoardMemberRow => [
      `${id}`,
      random() < 0.1 ? null : Math.floor(random() * 10),
      random() < 0.1 ? null : `clan ${Math.floor(random() * 5)}`,
      random() < 0.1 ? null : `F${Math.floor(random() * 4)}`,
    ];
    state.replaceAll(Array.from({ length: 3000 }, (_unused, id) => row(id)));
    // A limit below the membership, so the displayed boundary moves too.
    let client: BoardResult = state.buildResult(2000);

    for (let round = 0; round < 200; round += 1) {
      const changedIds = Array.from({ length: 1 + Math.floor(random() * 5) }, () =>
        Math.floor(random() * 3200),
      );
      state.applyChanges(
        changedIds.map((id) => `${id}`),
        changedIds.filter(() => random() < 0.8).map(row),
      );
      const server = state.buildResult(2000);
      // The delta crosses JSON, as it does on the wire.
      client = applyBoardDelta(client, JSON.parse(JSON.stringify(diffBoardResults(client, server))));
      expect(client).toEqual(server);
    }
  });
});
