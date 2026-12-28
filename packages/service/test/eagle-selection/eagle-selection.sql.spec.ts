import { describe, expect, it } from 'vitest';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../src/eagle-selection/preset-selection.constants';
import { buildEagleSelectionConditions } from '../../src/eagle-selection/eagle-selection.sql';
import { SqlParameterBinder } from '../../src/database/sql-parameters';

const build = (
  selection: Parameters<typeof buildEagleSelectionConditions>[0],
  expandedPresetSelection = EMPTY_EXPANDED_PRESET_SELECTION,
) => {
  const sql = new SqlParameterBinder();

  return {
    conditions: buildEagleSelectionConditions(selection, expandedPresetSelection, sql),
    bindings: sql.bindings,
  };
};

describe('buildEagleSelectionConditions', () => {
  it('matches nothing for an empty selection instead of the whole table', () => {
    expect(build({})).toEqual({ conditions: ['false'], bindings: [] });
    expect(build({ campaignId: 4 })).toEqual({ conditions: ['false'], bindings: [] });
  });

  it('combines fox, owl, boar, wolf and hawk selections with OR', () => {
    const { conditions, bindings } = build({
      foxIds: ['f1'],
      owlIds: ['o1'],
      boarIds: ['b1'],
      wolfIds: ['w1'],
      hawkIds: ['h1'],
    });

    expect(conditions).toEqual([
      '(eagle_row.fox_id = ANY(?::text[]) OR eagle_row.fox_owl_id = ANY(?::text[]) OR eagle_row.fox_boar_id = ANY(?::text[]) OR eagle_row.wolf_ids && ?::text[] OR eagle_row.hawk_ids && ?::text[])',
    ]);
    expect(bindings).toEqual([['f1'], ['o1'], ['b1'], ['w1'], ['h1']]);
  });

  it('narrows with AND by eagle ids, elephants and campaign', () => {
    const { conditions, bindings } = build({
      foxIds: ['f1'],
      eagleIds: ['e1', 'e2'],
      elephantIds: ['el1'],
      campaignId: 0,
    });

    expect(conditions).toEqual([
      '(eagle_row.fox_id = ANY(?::text[]))',
      'eagle_row.eagle_id = ANY(?::text[])',
      'eagle_row.elephant_ids && ?::text[]',
      'eagle_row.campaign_ids @> ARRAY[?::int]',
    ]);
    expect(bindings).toEqual([['f1'], ['e1', 'e2'], ['el1'], 0]);
  });

  it('selects by eagle ids alone without a related-selection group', () => {
    expect(build({ eagleIds: ['e1'] }).conditions).toEqual(['eagle_row.eagle_id = ANY(?::text[])']);
  });

  it('adds the ids a preset expands to, next to the directly selected ones', () => {
    const { conditions, bindings } = build(
      { foxIds: ['f1'], presetIds: ['p1'] },
      { foxIds: ['f2'], owlIds: ['o2'], boarIds: [] },
    );

    expect(conditions).toEqual([
      '(eagle_row.fox_id = ANY(?::text[]) OR eagle_row.fox_owl_id = ANY(?::text[]))',
    ]);
    expect(bindings).toEqual([['f1', 'f2'], ['o2']]);
  });

  it('matches nothing when the only selection is a preset that expands to nothing', () => {
    expect(build({ presetIds: ['p1'] })).toEqual({ conditions: ['false'], bindings: [] });
  });
});
