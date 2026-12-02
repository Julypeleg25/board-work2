import { describe, expect, it } from 'vitest';
import { cardViewDataSchema, eagleViewDataSchema, MAX_VIEW_JSON_DEPTH, MAX_VIEW_JSON_NODES } from '../src';

const map = { longitude: 34, latitude: 32, huntStatus: null, tetherStatus: null, isTimeCritical: false };
const envelope = { eagleId: '1', view: 'MAP', token: 'token', data: map };
describe('Part 11 local view data boundaries', () => {
  it('bounds document depth and node count without recursion or copying accepted documents', () => {
    let document = null;
    for (let depth = 0; depth < MAX_VIEW_JSON_DEPTH; depth += 1) document = [document];
    expect(cardViewDataSchema.shape.pelt.parse(document)).toBe(document);
    expect(cardViewDataSchema.shape.pelt.safeParse([document]).success).toBe(false);
    expect(cardViewDataSchema.shape.pelt.safeParse(Array(MAX_VIEW_JSON_NODES).fill(null)).success).toBe(
      false,
    );
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    expect(cardViewDataSchema.shape.pelt.safeParse(cyclic).success).toBe(false);
  });
  it('requires named MAP fields and paired finite WGS84 coordinates', () => {
    expect(eagleViewDataSchema.safeParse(envelope).success).toBe(true);
    for (const data of [
      {},
      { ...map, longitude: '34' },
      { ...map, longitude: NaN },
      { ...map, latitude: 91 },
      { ...map, longitude: null },
      { ...map, isTimeCritical: 1 },
    ]) {
      expect(eagleViewDataSchema.safeParse({ ...envelope, data }).success).toBe(false);
    }
    expect(
      eagleViewDataSchema.safeParse({ ...envelope, data: { ...map, latitude: null, longitude: null } })
        .success,
    ).toBe(true);
  });
  it('rejects a missing or wrong ROW field and malformed CARD JSON', () => {
    const row = {
      trailStep: null,
      trailStepNumber: '1',
      tetherStatus: null,
      groveRank: null,
      huntStatus: null,
      linkStatus: null,
      chosenWolvesStatus: null,
      isTimeCritical: false,
      latestEventAt: '2026-11-20T00:00:00.000000Z',
      mooseCode: null,
      foxName: null,
    };
    expect(eagleViewDataSchema.safeParse({ ...envelope, view: 'ROW', data: row }).success).toBe(true);
    expect(
      eagleViewDataSchema.safeParse({ ...envelope, view: 'ROW', data: { ...row, groveRank: '1' } }).success,
    ).toBe(false);
    expect(
      eagleViewDataSchema.safeParse({ ...envelope, view: 'CARD', data: { pelt: () => 1 } }).success,
    ).toBe(false);
  });
});
