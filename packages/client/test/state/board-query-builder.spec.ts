import { CharacterType, GroupOption, SortDirection, SortOption } from '@herd/models';
import { describe, expect, it } from 'vitest';
import {
  boardLabel,
  buildBoardQuery,
  parseIds,
  withGroupBy,
  type BoardForm,
} from '../../src/state/board-query-builder';
import { createBoardQuery } from '../helpers/test-data';

const form: BoardForm = {
  kind: 'wolfIds',
  ids: 'w1, w2',
  groupBy: '',
  sort: SortOption.EAGLE_ID,
  direction: SortDirection.ASC,
};

describe('parseIds', () => {
  it('splits ids on commas and any whitespace', () => {
    expect(parseIds('a, b\tc\nd  ,e')).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('removes duplicate ids and keeps the first-seen order', () => {
    expect(parseIds('b a b a')).toEqual(['b', 'a']);
  });

  it('returns no ids for empty text or separators only', () => {
    expect(parseIds('')).toEqual([]);
    expect(parseIds(' , ,\n')).toEqual([]);
  });
});

describe('buildBoardQuery', () => {
  it('builds a query that selects the typed ids by the chosen kind', () => {
    expect(buildBoardQuery(form, CharacterType.NOT_FLYING)).toEqual({
      characterType: CharacterType.NOT_FLYING,
      selection: { wolfIds: ['w1', 'w2'] },
      filters: {},
      groupBy: [],
      sort: { field: SortOption.EAGLE_ID, direction: SortDirection.ASC },
    });
  });

  it('adds the chosen grouping and sort', () => {
    const query = buildBoardQuery(
      {
        ...form,
        groupBy: GroupOption.FANG,
        sort: SortOption.MOOSE_CODE,
        direction: SortDirection.DESC,
      },
      CharacterType.OPERATIONAL,
    );

    expect(query).toMatchObject({
      groupBy: [GroupOption.FANG],
      sort: { field: SortOption.MOOSE_CODE, direction: SortDirection.DESC },
    });
  });

  it('builds nothing when no id was typed', () => {
    expect(buildBoardQuery({ ...form, ids: '  ' }, CharacterType.OPERATIONAL)).toBeNull();
  });
});

describe('boardLabel', () => {
  it('names the selection kind and its ids', () => {
    expect(boardLabel({ kind: 'wolfIds', ids: 'w1 w2' })).toBe('Wolves: w1, w2');
  });

  it('shows the first three ids and how many more there are', () => {
    expect(boardLabel({ kind: 'eagleIds', ids: '1 2 3' })).toBe('Eagles: 1, 2, 3');
    expect(boardLabel({ kind: 'eagleIds', ids: '1 2 3 4 5' })).toBe('Eagles: 1, 2, 3 +2');
  });
});

describe('withGroupBy', () => {
  const query = createBoardQuery({ groupBy: [GroupOption.FANG, GroupOption.CLAN, GroupOption.TANGLE] });

  it('replaces the option of a level with a new option', () => {
    expect(withGroupBy(query, 1, GroupOption.HAWK).groupBy).toEqual([
      GroupOption.FANG,
      GroupOption.HAWK,
      GroupOption.TANGLE,
    ]);
  });

  it('adds a level after the last one, also when a later level number is given', () => {
    expect(withGroupBy(query, 3, GroupOption.HAWK).groupBy).toHaveLength(4);
    expect(withGroupBy(createBoardQuery(), 5, GroupOption.HAWK).groupBy).toEqual([GroupOption.HAWK]);
  });

  it('moves an option that is already used to the chosen level, without repeating it', () => {
    expect(withGroupBy(query, 0, GroupOption.TANGLE).groupBy).toEqual([
      GroupOption.TANGLE,
      GroupOption.FANG,
      GroupOption.CLAN,
    ]);
    expect(withGroupBy(query, 2, GroupOption.FANG).groupBy).toEqual([
      GroupOption.CLAN,
      GroupOption.TANGLE,
      GroupOption.FANG,
    ]);
  });

  it('removes a level and every level below it when the option is cleared', () => {
    expect(withGroupBy(query, 1, '').groupBy).toEqual([GroupOption.FANG]);
    expect(withGroupBy(query, 0, '').groupBy).toEqual([]);
  });

  it('returns a new query and leaves the given one unchanged', () => {
    const changedQuery = withGroupBy(query, 0, '');

    expect(changedQuery).not.toBe(query);
    expect(query.groupBy).toHaveLength(3);
    expect(changedQuery.selection).toBe(query.selection);
  });
});
