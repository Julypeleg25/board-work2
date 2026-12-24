import { describe, expect, it } from 'vitest';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { isImpactedByChange, toChangeEvent } from '../../../src/database/change-log/change-event.utils';
import type { ChangeLogRow } from '../../../src/database/change-log/change-log.queries.types';
import { createChange } from '../../helpers/test-data';

const createRow = (overrides: Partial<ChangeLogRow> = {}): ChangeLogRow => ({
  kind: CHANGE_KIND.EAGLE,
  eagle_id: '101',
  keys: ['eagle:101', 'fox:301'],
  impact: 3,
  changed_fields: ['fox_id'],
  source_table: null,
  detection_delay_seconds: 0.1,
  ...overrides,
});

describe('CHANGE_KIND and QUERY_IMPACT', () => {
  it('match the numbers the database triggers write', () => {
    expect(CHANGE_KIND).toEqual({ EAGLE: 0, FINDER_SELECTION: 1, SOURCE_ROW: 2 });
    expect(QUERY_IMPACT).toEqual({ BOARD: 1, ENTITY_DATA: 2, FILTER_OPTIONS: 4 });
  });
});

describe('toChangeEvent', () => {
  it('maps a change-log row to a change event', () => {
    expect(toChangeEvent(createRow())).toEqual({
      kind: CHANGE_KIND.EAGLE,
      entityId: '101',
      changeKeys: ['eagle:101', 'fox:301'],
      queryImpact: 3,
      changedFields: ['fox_id'],
      sourceTable: null,
    });
  });

  it('accepts every known kind', () => {
    for (const kind of Object.values(CHANGE_KIND)) {
      expect(toChangeEvent(createRow({ kind })).kind).toBe(kind);
    }
  });

  it('refuses a kind the service does not know, so a newer database cannot be silently misread', () => {
    expect(() => toChangeEvent(createRow({ kind: 9 }))).toThrow('Unknown database change kind: 9');
  });
});

describe('isImpactedByChange', () => {
  it('is true when the change carries the asked impact', () => {
    const change = createChange({ queryImpact: QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS });

    expect(isImpactedByChange(QUERY_IMPACT.BOARD, change)).toBe(true);
    expect(isImpactedByChange(QUERY_IMPACT.FILTER_OPTIONS, change)).toBe(true);
    expect(isImpactedByChange(QUERY_IMPACT.ENTITY_DATA, change)).toBe(false);
  });

  it('is true when the change carries any one of several asked impacts', () => {
    const change = createChange({ queryImpact: QUERY_IMPACT.FILTER_OPTIONS });

    expect(isImpactedByChange(QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS, change)).toBe(true);
    expect(isImpactedByChange(QUERY_IMPACT.BOARD | QUERY_IMPACT.ENTITY_DATA, change)).toBe(false);
  });
});
