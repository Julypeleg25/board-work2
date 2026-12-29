import { describe, expect, it } from 'vitest';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { hasQueryImpact } from '../../../src/database/change-log/change-event.utils';
import { createChange } from '../../helpers/test-data';

describe('CHANGE_KIND and QUERY_IMPACT', () => {
  it('match the numbers the database triggers write', () => {
    expect(CHANGE_KIND).toEqual({ EAGLE: 0, FINDER_SELECTION: 1, SOURCE_ROW: 2 });
    expect(QUERY_IMPACT).toEqual({ BOARD: 1, ENTITY_DATA: 2, FILTER_OPTIONS: 4 });
  });
});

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
