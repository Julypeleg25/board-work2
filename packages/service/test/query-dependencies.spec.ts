import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardQuery, GroupOption, SortOption } from '@herd/contract';
import { buildBoardStatement, buildCountStatement, sourceIds } from '../src/board-query/flat-sql';
import {
  compileBoardDeps,
  compileCountDeps,
  compileOptionsDeps,
  FLAT_FIELDS,
  FILTER_FIELDS,
  mayAffectConsumer,
  ProjectionColumnChange,
} from '../src/board-query/query-dependencies';
import { NO_PRESETS } from '../src/registry/selection-keys';
import { QueryDependencyIndex, ChangeBatch, ChangeRow } from '../src/registry/board-registry';
import { changedEagleViews } from '../src/eagle-views/changed-item-ids';

const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { wolfIds: ['701'], hawkIds: ['801'] },
  filters: {},
  groupBy: ['CLAN'],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 10,
};
const change = (changedFields: string[]): ChangeRow => ({
  seq: 1n,
  kind: 'eagle',
  eagleId: '101',
  op: 'update',
  impact: ['board-results', 'item-views'],
  keys: ['wolf:701'],
  changedFields,
  dependencySchemaVersion: 1,
  membershipChanged: false,
});
const batch = (row: ChangeRow): ChangeBatch => ({
  tickId: 1,
  at: 0,
  rows: [row],
  requiredReadVisibility: { databaseSourceId: 'L', lsn: 1n, observedOnStandby: false, xmax: 0n },
});

describe('query dependency compiler and conservative fallback', () => {
  it('preserves opaque source identities without numeric or UUID coercion', () => {
    const ids = ['abc', '01', '-1', '9223372036854775808', '00000000-0000-4000-8000-00000000000A'];
    expect(sourceIds(ids)).toEqual(ids);
    expect(() => sourceIds([''])).toThrow('nonempty');
  });
  it('skips an unused field and separates count from group, sort and options', () => {
    expect(mayAffectConsumer({ ...change([]), kind: 'lab-bank-item' }, compileBoardDeps(query))).toBe(false);
    expect(mayAffectConsumer(change(['fang']), compileBoardDeps(query))).toBe(false);
    expect(mayAffectConsumer(change(['fang']), compileOptionsDeps(query.selection))).toBe(true);
    expect(mayAffectConsumer(change(['moose_id']), compileOptionsDeps(query.selection))).toBe(false);
    expect(mayAffectConsumer(change(['fox_id']), compileCountDeps(query))).toBe(false);
    expect(
      mayAffectConsumer(change(['fox_id']), compileCountDeps({ ...query, selection: { foxIds: ['301'] } })),
    ).toBe(true);
    expect(mayAffectConsumer(change(['clan']), compileBoardDeps(query))).toBe(true);
    expect(mayAffectConsumer(change(['clan']), compileCountDeps(query))).toBe(false);
    expect(mayAffectConsumer(change(['grove_rank']), compileCountDeps(query))).toBe(false);
    expect(mayAffectConsumer(change(['grove_rank']), compileBoardDeps(query))).toBe(true);
    expect(
      mayAffectConsumer(change(['fang']), compileCountDeps({ ...query, filters: { fang: ['x'] } })),
    ).toBe(true);
  });

  it('never skips unknown fields, versions, historical events, inserts, deletes, membership or presets', () => {
    const deps = compileCountDeps(query);
    for (const row of [
      change(['future_field']),
      { ...change([]), dependencySchemaVersion: 2 },
      { ...change([]), changedFields: null },
      { ...change([]), membershipChanged: undefined },
      { ...change([]), membershipChanged: true },
      { ...change([]), op: 'delete' as const },
      { ...change([]), kind: 'finder-selection' },
      change(['moose_id']),
    ] satisfies ProjectionColumnChange[]) {
      expect(mayAffectConsumer(row, deps)).toBe(true);
    }
  });

  it('keeps direct selected-name dependencies independently of projected row deltas', () => {
    const registry = new QueryDependencyIndex();
    const wolfGroup = {
      keys: ['wolf:701'],
      interests: ['board-results', 'filter-options'],
      dependencies: compileBoardDeps({ ...query, groupBy: ['WOLF'] }),
      notify: () => undefined,
    };
    const count = {
      keys: ['wolf:701'],
      interests: ['board-results'],
      dependencies: compileCountDeps(query),
      notify: () => undefined,
    };
    registry.register(wolfGroup);
    registry.register(count);
    const affected = registry.affected(
      batch({ ...change([]), kind: 'filter-options', impact: ['filter-options'] }),
    );
    expect(affected.has(wolfGroup)).toBe(true);
    expect(affected.has(count)).toBe(false);
    expect(
      mayAffectConsumer(
        { ...change([]), kind: 'filter-options', sourceTable: 'otter' },
        wolfGroup.dependencies,
      ),
    ).toBe(false);
    expect(
      mayAffectConsumer(
        { ...change([]), kind: 'filter-options', sourceTable: 'hawk' },
        wolfGroup.dependencies,
      ),
    ).toBe(false);
  });

  it('keeps every installed flat column in the versioned comparison and typed inventory', () => {
    const sql = readFileSync(resolve(__dirname, '../../../../db/board/10-board-tables.sql'), 'utf8');
    const definition = sql.slice(
      sql.indexOf('CREATE TABLE IF NOT EXISTS board.eagle_row ('),
      sql.indexOf('PRIMARY KEY (kind, eagle_id)'),
    );
    const columns = [
      ...definition
        .replace(/--[^\n]*/g, '')
        .matchAll(/\b([a-z_]+)\s+(?:bigint|smallint|uuid|int|boolean|text|timestamptz|geometry)\b/g),
    ].map((match) => match[1]);
    expect([...FLAT_FIELDS].sort()).toEqual(columns.sort());
    const comparison = sql.slice(
      sql.indexOf('CREATE OR REPLACE FUNCTION board.changed_fields'),
      sql.indexOf('$fields$;'),
    );
    for (const column of FLAT_FIELDS) expect(comparison).toContain(`THEN '${column}'`);
  });

  it('covers all SQL field reads across every filter, sort and grouping option', () => {
    const filters = Object.fromEntries(
      Object.keys(FILTER_FIELDS).map((key) => [
        key,
        key === 'polygons'
          ? [
              [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
                { x: 1, y: 1 },
              ],
            ]
          : ['isAlternative', 'policy', 'isTimeCritical', 'onlyExistingSites', 'hasPartner'].includes(key)
            ? true
            : ['remark', 'clan'].includes(key)
              ? 'x'
              : key === 'isBlocked'
                ? ['EMPTY']
                : ['groveRankOptions', 'reserveRank'].includes(key)
                  ? [1]
                  : key === 'isGrazingOptions'
                    ? [true]
                    : ['1'],
      ]),
    );
    const allFilters = { ...query, filters };
    for (const groupBy of [
      [],
      ...Object.values(GroupOption)
        .filter((option) => option !== 'HORNET_NAME')
        .map((group) => [group]),
    ]) {
      for (const field of Object.values(SortOption)) {
        const configured: BoardQuery = { ...allFilters, groupBy, sort: { field, direction: 'ASC' } };
        const deps = compileBoardDeps(configured);
        for (const match of buildBoardStatement(configured, NO_PRESETS).sql.matchAll(
          /\beagle_row\.([a-z_]+)/g,
        )) {
          expect([...deps.fields], `${groupBy}/${field}/${match[1]}`).toContain(match[1]);
        }
      }
    }
    const deps = compileCountDeps(allFilters);
    for (const match of buildCountStatement(allFilters, NO_PRESETS).sql.matchAll(/\beagle_row\.([a-z_]+)/g)) {
      expect([...deps.fields]).toContain(match[1]);
    }
  });

  it('routes only actual ROW/CARD/MAP dependencies and keeps document and unknown fallbacks', () => {
    expect([...changedEagleViews(batch(change(['fang'])))]).toEqual([]);
    expect([...changedEagleViews(batch(change(['moose_location']))).keys()]).toEqual(['MAP']);
    expect([...changedEagleViews(batch(change(['trail_step_number']))).keys()]).toEqual(['ROW', 'CARD']);
    expect([...changedEagleViews(batch(change(['version', 'updated_at'])))]).toEqual([]);
    expect([
      ...changedEagleViews(batch({ ...change([]), impact: ['item-views'], changedFields: null })).keys(),
    ]).toEqual(['CARD']);
    expect([...changedEagleViews(batch(change(['future_field']))).keys()]).toEqual(['ROW', 'CARD', 'MAP']);
  });
});
