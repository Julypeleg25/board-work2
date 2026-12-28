import { BlockedState, type BoardFilters } from '@herd/models';
import { describe, expect, it } from 'vitest';
import { buildFilterConditions, polygonCoordinatesToWkt } from '../../../src/board/sql/board-filters.sql';
import { SqlParameterBinder } from '../../../src/database/sql-parameters';
import { countPlaceholders } from '../../helpers/sql';

const build = (filters: BoardFilters) => {
  const sql = new SqlParameterBinder();

  return { conditions: buildFilterConditions(filters, sql), bindings: sql.bindings };
};

describe('polygonCoordinatesToWkt', () => {
  it('closes the ring by repeating the first corner', () => {
    expect(
      polygonCoordinatesToWkt([
        { x: 1, y: 2 },
        { x: 3, y: 4 },
        { x: 5, y: 6 },
      ]),
    ).toBe('POLYGON((1 2, 3 4, 5 6, 1 2))');
  });

  it('orders the corners by serial number when they have one', () => {
    expect(
      polygonCoordinatesToWkt([
        { x: 5, y: 6, serialNumber: 3 },
        { x: 1, y: 2, serialNumber: 1 },
        { x: 3, y: 4, serialNumber: 2 },
      ]),
    ).toBe('POLYGON((1 2, 3 4, 5 6, 1 2))');
  });
});

describe('buildFilterConditions', () => {
  it('adds no condition for no filters or empty lists', () => {
    expect(build({})).toEqual({ conditions: [], bindings: [] });
    expect(build({ fang: [], isPrevented: [], polygons: [], approvalA: [] })).toEqual({
      conditions: [],
      bindings: [],
    });
  });

  it('filters value lists with typed array comparisons', () => {
    expect(build({ fang: ['bite'], groveRankOptions: [1, 2], isGrazingOptions: [true] })).toEqual({
      conditions: [
        'eagle_row.grove_rank = ANY(?::int[])',
        'eagle_row.is_grazing = ANY(?::boolean[])',
        'eagle_row.fang = ANY(?::text[])',
      ],
      bindings: [[1, 2], [true], ['bite']],
    });
  });

  it('distinguishes true, false and unset for boolean filters', () => {
    expect(build({ policy: true }).conditions).toEqual(['eagle_row.has_policy']);
    expect(build({ policy: false }).conditions).toEqual(['NOT eagle_row.has_policy']);
    expect(build({ isAlternative: false })).toEqual({
      conditions: ['eagle_row.is_alternative = ?'],
      bindings: [false],
    });
    expect(build({ hasPartner: true })).toEqual({
      conditions: ['eagle_row.moose_has_partner = ?'],
      bindings: [true],
    });
  });

  it('applies only-existing-sites when it is true', () => {
    expect(build({ onlyExistingSites: true }).conditions).toEqual(['eagle_row.moose_exists']);
    expect(build({ onlyExistingSites: false }).conditions).toEqual([]);
  });

  it('reads the latest-event filter as has-event, no-event or a time range', () => {
    expect(build({ latestEventAt: { isPresent: true } }).conditions).toEqual([
      'eagle_row.latest_event_at IS NOT NULL',
    ]);
    expect(build({ latestEventAt: { isPresent: false } }).conditions).toEqual([
      'eagle_row.latest_event_at IS NULL',
    ]);
    expect(build({ latestEventAt: { from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' } })).toEqual({
      conditions: ['eagle_row.latest_event_at BETWEEN ?::timestamptz AND ?::timestamptz'],
      bindings: ['2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'],
    });
  });

  it('searches remark, clan and moose codes as contained text, passed as bindings', () => {
    expect(build({ remark: "o'clock", clan: 'north', mooseCodes: ['A1', 'B2'] })).toEqual({
      conditions: [
        'eagle_row.remark LIKE ?',
        'eagle_row.clan LIKE ?',
        '(eagle_row.moose_code LIKE ? OR eagle_row.moose_code LIKE ?)',
      ],
      bindings: ["%o'clock%", '%north%', '%A1%', '%B2%'],
    });
  });

  it('searches for %, _ and backslash as ordinary characters', () => {
    expect(build({ remark: '50%_a\\b' }).bindings).toEqual(['%50\\%\\_a\\\\b%']);
  });

  it('applies the time-critical filter only together with a filter that activates it', () => {
    expect(build({ isTimeCritical: true }).conditions).toEqual([]);
    expect(build({ isTimeCritical: false, fang: ['bite'] })).toEqual({
      conditions: ['eagle_row.fang = ANY(?::text[])', 'eagle_row.is_time_critical = ?'],
      bindings: [['bite'], false],
    });
  });

  it('matches blocked states only for eagles whose moose exists', () => {
    expect(build({ isPrevented: [BlockedState.BLOCKED, BlockedState.EMPTY] }).conditions).toEqual([
      "(eagle_row.moose_exists AND (eagle_row.moose_is_prevented = 'true' OR eagle_row.moose_is_prevented IS NULL))",
    ]);
  });

  it('matches a missing value when a nullable filter list includes null', () => {
    expect(build({ method: [null] })).toEqual({ conditions: ['eagle_row.method IS NULL'], bindings: [] });
    expect(build({ method: ['air'] })).toEqual({
      conditions: ['eagle_row.method = ANY(?::text[])'],
      bindings: [['air']],
    });
    expect(build({ method: ['air', null] })).toEqual({
      conditions: ['(eagle_row.method = ANY(?::text[]) OR eagle_row.method IS NULL)'],
      bindings: [['air', null]],
    });
  });

  it('matches any of several polygons', () => {
    const triangle = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    const { conditions, bindings } = build({ polygons: [triangle, triangle] });

    expect(conditions).toEqual([
      '(ST_Contains(ST_GeomFromText(?, 4326), eagle_row.moose_location) OR ST_Contains(ST_GeomFromText(?, 4326), eagle_row.moose_location))',
    ]);
    expect(bindings).toEqual(['POLYGON((0 0, 1 0, 0 1, 0 0))', 'POLYGON((0 0, 1 0, 0 1, 0 0))']);
  });

  it('filters by wolf, hawk, hornet and boar membership', () => {
    expect(build({ wolfFilter: ['w'], hawkFilter: ['h'], boarFilter: ['b'], hornet: ['x'] })).toEqual({
      conditions: [
        'eagle_row.fox_boar_id = ANY(?::text[])',
        'eagle_row.hornet_ids && ?::text[]',
        'eagle_row.wolf_ids && ?::text[]',
        'eagle_row.hawk_ids && ?::text[]',
      ],
      bindings: [['b'], ['x'], ['w'], ['h']],
    });
  });

  it('produces exactly one binding per placeholder when every filter is set', () => {
    const { conditions, bindings } = build({
      roleAndStep: ['a'],
      groveRankOptions: [1],
      isGrazingOptions: [false],
      isAlternative: true,
      tetherStatus: ['a'],
      chosenWolvesStatus: ['a'],
      otterId: ['a'],
      reserveRank: [1],
      latestEventAt: { from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' },
      fang: ['a'],
      tangle: ['a'],
      tangleReason: ['a'],
      remark: 'a',
      clan: 'a',
      policy: true,
      isTimeCritical: true,
      hornet: ['a'],
      approvalA: ['a'],
      approvalB: [null],
      approvalC: ['a', null],
      method: ['a'],
      coordinationStatus: ['a'],
      huntStatus: ['a'],
      polygons: [
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      ],
      onlyExistingSites: true,
      mooseCodes: ['a', 'b'],
      hasPartner: false,
      isPrevented: [BlockedState.NOT_BLOCKED],
      wolfFilter: ['a'],
      hawkFilter: ['a'],
      boarFilter: ['a'],
    });

    expect(countPlaceholders(conditions.join(' AND '))).toBe(bindings.length);
    expect(conditions).toHaveLength(31);
  });
});
