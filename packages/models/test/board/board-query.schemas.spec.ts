import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import {
  CharacterType,
  GroupOption,
  boardQuerySchema,
  boardSortSchema,
  SortDirection,
  SortOption,
} from '../../src/index';

const EAGLE_ID_SORT = { field: SortOption.EAGLE_ID, direction: SortDirection.ASC };

const getIssues = (schema: ZodType, input: unknown) => {
  const parseResult = schema.safeParse(input);

  return (parseResult.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`);
};

describe('boardSortSchema', () => {
  it('accepts the default sort and rejects unknown fields and directions', () => {
    expect(boardSortSchema.parse(EAGLE_ID_SORT)).toEqual(EAGLE_ID_SORT);
    expect(getIssues(boardSortSchema, { field: 'NOPE', direction: 'ASC' })).toHaveLength(1);
    expect(getIssues(boardSortSchema, { field: 'EAGLE_ID', direction: 'UP' })).toHaveLength(1);
  });
});

describe('boardQuerySchema', () => {
  const boardQuery = {
    characterType: CharacterType.EMPLOYMENT,
    selection: { foxIds: ['f1'] },
    filters: {},
    groupBy: [GroupOption.FANG, GroupOption.CLAN],
    sort: EAGLE_ID_SORT,
  };

  it('accepts a complete board query', () => {
    expect(boardQuerySchema.parse(boardQuery)).toEqual(boardQuery);
  });

  it('accepts every group option', () => {
    expect(getIssues(boardQuerySchema, { ...boardQuery, groupBy: Object.values(GroupOption) })).toEqual([]);
  });

  it('rejects a repeated or unknown group option', () => {
    expect(
      getIssues(boardQuerySchema, { ...boardQuery, groupBy: [GroupOption.FANG, GroupOption.FANG] }),
    ).toEqual(['groupBy: groupBy must not repeat a grouping dimension']);
    expect(getIssues(boardQuerySchema, { ...boardQuery, groupBy: ['NOPE'] })).toHaveLength(1);
  });

  it('requires the character type, filters, groupBy and sort', () => {
    const { selection } = boardQuery;

    expect(getIssues(boardQuerySchema, { selection }).map((issue) => issue.split(':')[0])).toEqual([
      'characterType',
      'filters',
      'groupBy',
      'sort',
    ]);
  });
});
