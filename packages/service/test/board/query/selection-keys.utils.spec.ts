import { describe, expect, it } from 'vitest';
import { getSelectionDependencyKeys, toSelectionKey } from '../../../src/board/query/selection-keys.utils';

describe('toSelectionKey', () => {
  it('uses the prefix:id form the database triggers write into change_log.keys', () => {
    expect(toSelectionKey('fox', '301')).toBe('fox:301');
  });
});

describe('getSelectionDependencyKeys', () => {
  it('creates one key per selected id of every selection field', () => {
    expect(
      getSelectionDependencyKeys({
        foxIds: ['f1'],
        owlIds: ['o1'],
        boarIds: ['b1'],
        wolfIds: ['w1'],
        hawkIds: ['h1'],
        elephantIds: ['el1'],
        eagleIds: ['e1', 'e2'],
        presetIds: ['p1'],
      }),
    ).toEqual([
      'fox:f1',
      'owl:o1',
      'boar:b1',
      'wolf:w1',
      'hawk:h1',
      'elephant:el1',
      'eagle:e1',
      'eagle:e2',
      'preset:p1',
    ]);
  });

  it('adds the foxes, owls and boars a preset expands to, without repeating ids selected directly', () => {
    expect(
      getSelectionDependencyKeys(
        { foxIds: ['f1'], presetIds: ['p1'] },
        { foxIds: ['f1', 'f2'], owlIds: ['o9'], boarIds: ['b9'] },
      ),
    ).toEqual(['fox:f1', 'fox:f2', 'owl:o9', 'boar:b9', 'preset:p1']);
  });

  it('has no keys for an empty selection and ignores the campaign, which is not a change key', () => {
    expect(getSelectionDependencyKeys({})).toEqual([]);
    expect(getSelectionDependencyKeys({ campaignId: 7 })).toEqual([]);
  });
});
