import { GroupOption, SortDirection, SortOption, type Selection } from '@herd/contract';
import { describe, expect, it } from 'vitest';
import { FLAT_FIELD, LABEL_SOURCE_TABLE } from '../../../src/board/query/query-dependencies.constants';
import {
  getBoardDependencies,
  getCountDependencies,
  getFilterOptionsDependencies,
  getGroupFields,
  isQueryAffectedByChange,
} from '../../../src/board/query/query-dependencies.utils';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import type { ChangeKind } from '../../../src/database/change-log/change-event.types';
import { createBoardQuery, createChange, createCountQuery } from '../../helpers/test-data';

describe('selection columns of a query', () => {
  const getSelectionFields = (selection: Selection) =>
    getCountDependencies(createCountQuery({ selection })).flatFields;

  it('always depends on the eagle id and the moose id and adds the column behind every selected field', () => {
    expect(getSelectionFields({})).toEqual(new Set([FLAT_FIELD.EAGLE_ID, FLAT_FIELD.MOOSE_ID]));
    expect(
      getSelectionFields({
        foxIds: ['f'],
        owlIds: ['o'],
        boarIds: ['b'],
        wolfIds: ['w'],
        hawkIds: ['h'],
        elephantIds: ['e'],
        campaignId: 0,
      }),
    ).toEqual(
      new Set([
        FLAT_FIELD.EAGLE_ID,
        FLAT_FIELD.MOOSE_ID,
        FLAT_FIELD.FOX_ID,
        FLAT_FIELD.FOX_OWL_ID,
        FLAT_FIELD.FOX_BOAR_ID,
        FLAT_FIELD.WOLF_IDS,
        FLAT_FIELD.HAWK_IDS,
        FLAT_FIELD.ELEPHANT_IDS,
        FLAT_FIELD.CAMPAIGN_IDS,
      ]),
    );
  });

  it('depends on fox, owl and boar columns for a preset, because a preset expands to those', () => {
    expect(getSelectionFields({ presetIds: ['p'] })).toEqual(
      new Set([
        FLAT_FIELD.EAGLE_ID,
        FLAT_FIELD.MOOSE_ID,
        FLAT_FIELD.FOX_ID,
        FLAT_FIELD.FOX_OWL_ID,
        FLAT_FIELD.FOX_BOAR_ID,
      ]),
    );
  });

  it('ignores empty id lists', () => {
    expect(getSelectionFields({ foxIds: [], wolfIds: [] })).toEqual(
      new Set([FLAT_FIELD.EAGLE_ID, FLAT_FIELD.MOOSE_ID]),
    );
  });
});

describe('getGroupFields', () => {
  it('groups wolves and hawks by name, or by id when specific ones are selected', () => {
    expect(getGroupFields(GroupOption.WOLF, {})).toEqual([FLAT_FIELD.WOLF_NAMES]);
    expect(getGroupFields(GroupOption.WOLF, { wolfIds: ['w'] })).toEqual([FLAT_FIELD.WOLF_IDS]);
    expect(getGroupFields(GroupOption.HAWK, {})).toEqual([FLAT_FIELD.HAWK_NAMES]);
    expect(getGroupFields(GroupOption.HAWK, { hawkIds: ['h'] })).toEqual([FLAT_FIELD.HAWK_IDS]);
  });

  it('groups boars by name, and also by id when specific boars are selected', () => {
    expect(getGroupFields(GroupOption.BOAR, {})).toEqual([FLAT_FIELD.BOAR_NAME]);
    expect(getGroupFields(GroupOption.BOAR, { boarIds: ['b'] })).toEqual([
      FLAT_FIELD.FOX_BOAR_ID,
      FLAT_FIELD.BOAR_NAME,
    ]);
  });

  it('uses the single column of a plain grouping', () => {
    expect(getGroupFields(GroupOption.FANG, {})).toEqual([FLAT_FIELD.FANG]);
  });
});

describe('getCountDependencies', () => {
  it('depends on the selection columns and the moose id every board row requires', () => {
    expect(getCountDependencies(createCountQuery()).flatFields).toEqual(
      new Set([FLAT_FIELD.EAGLE_ID, FLAT_FIELD.FOX_ID, FLAT_FIELD.MOOSE_ID]),
    );
  });

  it('adds the columns of active filters only', () => {
    const { flatFields } = getCountDependencies(
      createCountQuery({
        filters: { fang: ['bite'], tangle: [], isPrevented: ['BLOCKED'], onlyExistingSites: false },
      }),
    );

    expect(flatFields.has(FLAT_FIELD.FANG)).toBe(true);
    expect(flatFields.has(FLAT_FIELD.MOOSE_IS_PREVENTED)).toBe(true);
    expect(flatFields.has(FLAT_FIELD.MOOSE_EXISTS)).toBe(true);
    expect(flatFields.has(FLAT_FIELD.TANGLE)).toBe(false);
  });

  it('counts the time-critical filter only when another filter that activates it is set', () => {
    const alone = getCountDependencies(createCountQuery({ filters: { isTimeCritical: true } }));
    const activated = getCountDependencies(
      createCountQuery({ filters: { isTimeCritical: true, fang: ['bite'] } }),
    );

    expect(alone.flatFields.has(FLAT_FIELD.IS_TIME_CRITICAL)).toBe(false);
    expect(activated.flatFields.has(FLAT_FIELD.IS_TIME_CRITICAL)).toBe(true);
  });

  it('counts a false boolean filter as active', () => {
    const { flatFields } = getCountDependencies(createCountQuery({ filters: { policy: false } }));

    expect(flatFields.has(FLAT_FIELD.HAS_POLICY)).toBe(true);
  });
});

describe('getFilterOptionsDependencies', () => {
  it('depends on the selection columns and the four option columns', () => {
    expect(getFilterOptionsDependencies({ foxIds: ['f'] })).toEqual({
      flatFields: new Set([
        FLAT_FIELD.EAGLE_ID,
        FLAT_FIELD.FOX_ID,
        FLAT_FIELD.OTTER_ID,
        FLAT_FIELD.FANG,
        FLAT_FIELD.TANGLE,
        FLAT_FIELD.TANGLE_REASON,
      ]),
      isFilterOptionsQuery: true,
    });
  });
});

describe('getBoardDependencies', () => {
  it('adds the sort column and the columns of every grouping', () => {
    const { flatFields, selectedLabelKeys } = getBoardDependencies(
      createBoardQuery({
        groupBy: [GroupOption.FANG, GroupOption.WOLF],
        sort: { field: SortOption.MOOSE_CODE, direction: SortDirection.DESC },
      }),
    );

    expect(flatFields.has(FLAT_FIELD.MOOSE_CODE)).toBe(true);
    expect(flatFields.has(FLAT_FIELD.FANG)).toBe(true);
    expect(flatFields.has(FLAT_FIELD.WOLF_NAMES)).toBe(true);
    expect(selectedLabelKeys).toEqual(new Set());
  });

  it('records the selected wolves and hawks only when the board is grouped by them', () => {
    const selection = { wolfIds: ['w1', 'w2'], hawkIds: ['h1'] };
    const grouped = getBoardDependencies(createBoardQuery({ selection, groupBy: [GroupOption.WOLF] }));
    const ungrouped = getBoardDependencies(createBoardQuery({ selection }));

    expect(grouped.selectedLabelKeys).toEqual(new Set(['wolf:w1', 'wolf:w2']));
    expect(ungrouped.selectedLabelKeys).toEqual(new Set());
  });
});

describe('isQueryAffectedByChange', () => {
  it('is not affected by a change of a kind the service does not know', () => {
    const change = createChange({ kind: 9 as ChangeKind });

    expect(isQueryAffectedByChange(change, getCountDependencies(createCountQuery()))).toBe(false);
  });

  const countDependencies = getCountDependencies(createCountQuery({ filters: { fang: ['bite'] } }));
  const filterOptionsDependencies = getFilterOptionsDependencies({ foxIds: ['f'] });

  describe('eagle change', () => {
    it('affects a query that reads one of the changed columns', () => {
      const change = createChange({ changedFields: [FLAT_FIELD.REMARK, FLAT_FIELD.FANG] });

      expect(isQueryAffectedByChange(change, countDependencies)).toBe(true);
    });

    it('does not affect a query that reads none of the changed columns', () => {
      const change = createChange({ changedFields: [FLAT_FIELD.REMARK] });

      expect(isQueryAffectedByChange(change, countDependencies)).toBe(false);
    });

    it('affects every query when the changed columns are unknown, as for a deleted eagle', () => {
      expect(isQueryAffectedByChange(createChange({ changedFields: null }), countDependencies)).toBe(true);
    });

    it('does not affect board queries when it only changes entity data', () => {
      const change = createChange({ queryImpact: QUERY_IMPACT.ENTITY_DATA, changedFields: null });

      expect(isQueryAffectedByChange(change, countDependencies)).toBe(false);
    });
  });

  describe('finder selection change', () => {
    it('affects any board query registered under the changed preset', () => {
      const change = createChange({
        kind: CHANGE_KIND.FINDER_SELECTION,
        queryImpact: QUERY_IMPACT.BOARD | QUERY_IMPACT.ENTITY_DATA,
      });

      expect(isQueryAffectedByChange(change, countDependencies)).toBe(true);
    });
  });

  describe('source row change', () => {
    const sourceRowChange = (overrides: Parameters<typeof createChange>[0]) =>
      createChange({ kind: CHANGE_KIND.SOURCE_ROW, ...overrides });

    it('affects only filter-options queries when it changes option lists', () => {
      const change = sourceRowChange({ queryImpact: QUERY_IMPACT.FILTER_OPTIONS, sourceTable: 'otter' });

      expect(isQueryAffectedByChange(change, filterOptionsDependencies)).toBe(true);
      expect(isQueryAffectedByChange(change, countDependencies)).toBe(false);
    });

    it('affects a board grouped by selected wolves only when one of those wolves changed', () => {
      const boardDependencies = getBoardDependencies(
        createBoardQuery({ selection: { wolfIds: ['w1'] }, groupBy: [GroupOption.WOLF] }),
      );
      const renamed = (wolfId: string) =>
        sourceRowChange({
          queryImpact: QUERY_IMPACT.BOARD,
          sourceTable: LABEL_SOURCE_TABLE.WOLF,
          changeKeys: [`wolf:${wolfId}`],
        });

      expect(isQueryAffectedByChange(renamed('w1'), boardDependencies)).toBe(true);
      expect(isQueryAffectedByChange(renamed('w2'), boardDependencies)).toBe(false);
    });

    it('does not affect a board that shows no selected wolf names', () => {
      const boardDependencies = getBoardDependencies(createBoardQuery({ selection: { wolfIds: ['w1'] } }));
      const change = sourceRowChange({
        queryImpact: QUERY_IMPACT.BOARD,
        sourceTable: LABEL_SOURCE_TABLE.WOLF,
        changeKeys: ['wolf:w1'],
      });

      expect(isQueryAffectedByChange(change, boardDependencies)).toBe(false);
    });

    it('affects a hawk change both as a board label and as a filter option', () => {
      const change = sourceRowChange({
        queryImpact: QUERY_IMPACT.BOARD | QUERY_IMPACT.FILTER_OPTIONS,
        sourceTable: LABEL_SOURCE_TABLE.HAWK,
        changeKeys: ['hawk:h1'],
      });
      const boardDependencies = getBoardDependencies(
        createBoardQuery({ selection: { hawkIds: ['h1'] }, groupBy: [GroupOption.HAWK] }),
      );

      expect(isQueryAffectedByChange(change, boardDependencies)).toBe(true);
      expect(isQueryAffectedByChange(change, filterOptionsDependencies)).toBe(true);
      expect(isQueryAffectedByChange(change, countDependencies)).toBe(false);
    });

    it('affects board queries for a board-impact change from a table that is not a label table', () => {
      const change = sourceRowChange({ queryImpact: QUERY_IMPACT.BOARD, sourceTable: null });

      expect(isQueryAffectedByChange(change, countDependencies)).toBe(true);
    });
  });
});
