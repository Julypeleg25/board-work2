import { describe, expect, it } from 'vitest';
import {
  FETCH_EAGLE_PLANNING_NAMES_SQL,
  fetchEaglePlanningNames,
} from '../../../src/eagles/lookup/eagle-planning-names.queries';
import { createMockTransaction } from '../../helpers/mock-database';

describe('fetchEaglePlanningNames', () => {
  it('returns the planning names of the given eagle', async () => {
    const planningNames = { wolfNames: ['Pack A'], hawkNames: ['Hawk One'], campaignNames: [] };
    const { raw, transaction } = createMockTransaction([planningNames]);

    await expect(fetchEaglePlanningNames('101', transaction)).resolves.toBe(planningNames);
    expect(raw).toHaveBeenCalledExactlyOnceWith(FETCH_EAGLE_PLANNING_NAMES_SQL, ['101']);
  });
});
