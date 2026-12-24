import { describe, expect, it } from 'vitest';
import { buildFilterOptionsStatement } from '../../../src/board/filter-options/filter-options.sql';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/board/query/board-query.constants';
import { expectOneBindingPerPlaceholder } from '../../helpers/sql';

describe('buildFilterOptionsStatement', () => {
  it('reads otters, fangs, tangles and tangle reasons from the selected eagles', () => {
    const statement = buildFilterOptionsStatement({ foxIds: ['f1'] }, EMPTY_EXPANDED_PRESET_SELECTION);

    expect(statement.sql).toContain('WHERE (eagle_row.fox_id = ANY(?::text[]))');
    expect(statement.sql).toContain('AS otters');
    expect(statement.sql).toContain('AS fangs');
    expect(statement.sql).toContain('AS tangles');
    expect(statement.sql).toContain('AS "tangleReasons"');
    expect(statement.bindings).toEqual([['f1']]);
  });

  it('returns empty wolf, hawk and boar lists when none of them is selected', () => {
    const statement = buildFilterOptionsStatement({ foxIds: ['f1'] }, EMPTY_EXPANDED_PRESET_SELECTION);

    expect(statement.sql).toContain(`'[]'::json AS wolves`);
    expect(statement.sql).toContain(`'[]'::json AS hawks`);
    expect(statement.sql).toContain(`'[]'::json AS boars`);
  });

  it('lists the selected wolves plus the wolves of selected hawks, the selected hawks and the selected boars', () => {
    const statement = buildFilterOptionsStatement(
      { wolfIds: ['w1'], hawkIds: ['h1'], boarIds: ['b1'] },
      EMPTY_EXPANDED_PRESET_SELECTION,
    );

    expect(statement.sql).toContain('source_row.id = ANY(?::text[]) OR source_row."hawkIds" && ?::varchar[]');
    expect(statement.sql).toContain('FROM herd.hawk source_row');
    expect(statement.sql).toContain('FROM herd.boar source_row');
    expect(statement.bindings).toEqual([['b1'], ['w1'], ['h1'], ['w1'], ['h1'], ['h1'], ['b1']]);
    expectOneBindingPerPlaceholder(statement);
  });

  it('lists the boars a preset expands to', () => {
    const statement = buildFilterOptionsStatement(
      { presetIds: ['p1'] },
      { foxIds: [], owlIds: [], boarIds: ['b7'] },
    );

    expect(statement.sql).toContain('FROM herd.boar source_row');
    expect(statement.bindings).toEqual([['b7'], ['b7']]);
    expectOneBindingPerPlaceholder(statement);
  });

  it('selects no eagles for an empty selection', () => {
    const statement = buildFilterOptionsStatement({}, EMPTY_EXPANDED_PRESET_SELECTION);

    expect(statement.sql).toContain('WHERE false)');
    expect(statement.bindings).toEqual([]);
  });
});
