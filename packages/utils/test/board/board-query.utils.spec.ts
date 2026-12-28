import { describe, expect, it } from 'vitest';
import { type BoardQuery, CharacterType, GroupOption, SortDirection, SortOption } from '@herd/models';
import { normalizeBoardCountQuery, normalizeBoardQuery, normalizeEagleSelectionQuery } from '../../src/index';

const EAGLE_ID_SORT = { field: SortOption.EAGLE_ID, direction: SortDirection.ASC };

describe('query normalization', () => {
  const query: BoardQuery = {
    characterType: CharacterType.FLYING_DRILL,
    selection: { foxIds: ['f2', 'f1'] },
    filters: { fang: ['b', 'a'], tangle: [] },
    groupBy: [GroupOption.FANG, GroupOption.CLAN],
    sort: EAGLE_ID_SORT,
  };

  it('normalizes the selection of a selection query and leaves out everything else', () => {
    expect(normalizeEagleSelectionQuery(query)).toEqual({
      characterType: CharacterType.FLYING_DRILL,
      selection: { foxIds: ['f1', 'f2'] },
    });
  });

  it('normalizes selection and filters of a count query, without grouping and sort', () => {
    expect(normalizeBoardCountQuery(query)).toEqual({
      characterType: CharacterType.FLYING_DRILL,
      selection: { foxIds: ['f1', 'f2'] },
      filters: { fang: ['a', 'b'] },
    });
  });

  it('keeps the grouping order of a board query, because it defines the group levels', () => {
    expect(normalizeBoardQuery(query)).toEqual({
      characterType: CharacterType.FLYING_DRILL,
      selection: { foxIds: ['f1', 'f2'] },
      filters: { fang: ['a', 'b'] },
      groupBy: [GroupOption.FANG, GroupOption.CLAN],
      sort: EAGLE_ID_SORT,
    });
  });

  it('gives the same result when applied twice', () => {
    const normalizedQuery = normalizeBoardQuery(query);

    expect(normalizeBoardQuery(normalizedQuery)).toEqual(normalizedQuery);
  });
});
