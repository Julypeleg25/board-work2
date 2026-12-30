import { describe, expect, it } from 'vitest';
import { QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { hasQueryImpact } from '../../../src/database/change-log/change-event.utils';
import { createChange } from '../../helpers/test-data';

describe('hasQueryImpact', () => {
  it('is true when the change carries the asked impact', () => {
    const change = createChange({ queryImpact: QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS });

    expect(hasQueryImpact(change, QUERY_IMPACT.BOARD)).toBe(true);
    expect(hasQueryImpact(change, QUERY_IMPACT.FILTER_OPTIONS)).toBe(true);
    expect(hasQueryImpact(change, QUERY_IMPACT.ENTITY_DATA)).toBe(false);
  });

  it('is true when the change carries any one of several asked impacts', () => {
    const change = createChange({ queryImpact: QUERY_IMPACT.FILTER_OPTIONS });

    expect(hasQueryImpact(change, QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS)).toBe(true);
    expect(hasQueryImpact(change, QUERY_IMPACT.BOARD | QUERY_IMPACT.ENTITY_DATA)).toBe(false);
  });
});
