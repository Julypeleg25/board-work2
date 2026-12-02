import { describe, expect, it } from 'vitest';
import { GroupOption, GROUP_OPTION_LABELS, boardQuerySchema, SORT_OPTION_LABELS } from '../src';

describe('Herd board vocabulary', () => {
  it.each(Object.values(GroupOption))('validates herd group %s', (group) => {
    const result = boardQuerySchema.safeParse({
      herdEnvironment: 'LOCAL', selection: {}, filters: {}, groupBy: [group],
      sort: { field: 'EAGLE_ID', direction: 'ASC' }, limit: 10000,
    });
    expect(result.success).toBe(group !== 'HORNET_NAME');
    if (result.success) expect(result.data.groupBy).toEqual([group]);
  });

  it('keeps twenty herd concepts distinct and labels their ranks correctly', () => {
    expect(new Set(Object.values(GroupOption)).size).toBe(20);
    expect(GROUP_OPTION_LABELS.TETHER_STATUS).toBe('Tether status');
    expect(GROUP_OPTION_LABELS.HUNT_STATUS).toBe('Hunt status');
    expect(GROUP_OPTION_LABELS.GROVE_RANK_FILTER).toBe('Grove rank');
    expect(SORT_OPTION_LABELS.RESERVE_RANK).toBe('Reserve rank');
  });
});
