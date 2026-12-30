import { describe, expect, it } from 'vitest';
import { BlockedState, type BoardFilters } from '@herd/models';
import {
  isTimeCriticalFilterActive,
  normalizeBoardFilters,
} from '../../src/board-filters/board-filters.utils';

describe('isTimeCriticalFilterActive', () => {
  it('is false when the time-critical filter is not set', () => {
    expect(isTimeCriticalFilterActive({ fang: ['bite'] })).toBe(false);
  });

  it('is false when it is the only filter', () => {
    expect(isTimeCriticalFilterActive({ isTimeCritical: true })).toBe(false);
  });

  it('is true, for true and for false, next to each filter that activates it', () => {
    const activatingFilters: BoardFilters[] = [
      { roleAndStep: ['a'] },
      { groveRankOptions: [1] },
      { isGrazingOptions: true },
      { isAlternativeOptions: false },
      { tetherStatus: ['a'] },
      { chosenWolvesStatus: ['a'] },
      { otterId: ['a'] },
      { reserveRank: [1] },
      { hornet: ['a'] },
      { isPrevented: [BlockedState.BLOCKED] },
      { latestEventAt: { isPresent: true } },
      { fang: ['a'] },
      { tangle: ['a'] },
      { tangleReason: ['a'] },
      { policy: false },
      { remark: ['a'] },
      { clan: ['a'] },
    ];

    for (const filters of activatingFilters) {
      expect(isTimeCriticalFilterActive({ ...filters, isTimeCritical: true })).toBe(true);
      expect(isTimeCriticalFilterActive({ ...filters, isTimeCritical: false })).toBe(true);
    }
  });

  it('is false next to filters that do not activate it, and next to empty lists', () => {
    const otherFilters: BoardFilters[] = [
      { mooseCodes: ['a'] },
      { hasPartner: true },
      { onlyExistingSites: true },
      { approvalA: ['a'] },
      { method: ['a'] },
      { huntStatus: ['a'] },
      { wolfFilter: ['a'] },
      { hawkFilter: ['a'] },
      { boarFilter: ['a'] },
      { fang: [] },
    ];

    for (const filters of otherFilters) {
      expect(isTimeCriticalFilterActive({ ...filters, isTimeCritical: true })).toBe(false);
    }
  });
});

describe('normalizeBoardFilters', () => {
  it('sorts list filters and removes duplicate values', () => {
    expect(normalizeBoardFilters({ fang: ['b', 'a', 'b'], groveRankOptions: [3, 1, 3] })).toEqual({
      fang: ['a', 'b'],
      groveRankOptions: [1, 3],
    });
  });

  it('removes empty lists and missing values', () => {
    expect(normalizeBoardFilters({ fang: [], clan: undefined, remark: ['note'] })).toEqual({
      remark: ['note'],
    });
  });

  it('puts the "no value" option first in a list that allows it', () => {
    expect(normalizeBoardFilters({ approvalA: ['b', null, 'a'] })).toEqual({ approvalA: [null, 'a', 'b'] });
  });

  it('keeps the latest-event range as given', () => {
    const latestEventAt = { from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' };

    expect(normalizeBoardFilters({ latestEventAt })).toEqual({ latestEventAt });
  });

  it('keeps the order of polygons and their corners', () => {
    const polygon = [
      { x: 2, y: 2, serialNumber: 5 },
      { x: 1, y: 1, serialNumber: undefined },
      { x: 0, y: 0 },
    ];

    expect(normalizeBoardFilters({ polygons: [polygon] })).toEqual({
      polygons: [
        [
          { x: 2, y: 2, serialNumber: 5 },
          { x: 1, y: 1 },
          { x: 0, y: 0 },
        ],
      ],
    });
  });

  it('keeps false for boolean filters, except "only existing sites" which only filters when true', () => {
    expect(
      normalizeBoardFilters({
        isAlternativeOptions: false,
        policy: false,
        hasPartner: false,
        onlyExistingSites: false,
      }),
    ).toEqual({ isAlternativeOptions: false, policy: false, hasPartner: false });
    expect(normalizeBoardFilters({ onlyExistingSites: true })).toEqual({ onlyExistingSites: true });
  });

  it('removes the time-critical filter when no filter that activates it is set', () => {
    expect(normalizeBoardFilters({ isTimeCritical: true })).toEqual({});
    expect(normalizeBoardFilters({ isTimeCritical: true, fang: [], mooseCodes: ['A1'] })).toEqual({
      mooseCodes: ['A1'],
    });
  });

  it('keeps the time-critical filter, also when false, next to a filter that activates it', () => {
    expect(normalizeBoardFilters({ isTimeCritical: false, fang: ['bite'] })).toEqual({
      isTimeCritical: false,
      fang: ['bite'],
    });
  });
});
