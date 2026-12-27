import { BlockedState, isTimeCriticalFilterActive, type Filters, type PolygonPoint } from '@herd/contract';
import type { SqlParameterBinder } from '../../database/sql-parameters';

export const polygonCoordinatesToWkt = (corners: readonly PolygonPoint[]): string => {
  const orderedCorners =
    corners[0].serialNumber !== undefined
      ? [...corners].sort((left, right) => (left.serialNumber ?? 0) - (right.serialNumber ?? 0))
      : corners;
  const coordinates = orderedCorners.map((corner) => `${corner.x} ${corner.y}`);

  coordinates.push(coordinates[0]);

  return `POLYGON((${coordinates.join(', ')}))`;
};

const toContainsPattern = (searchedText: string): string => `%${searchedText.replace(/[\\%_]/g, '\\$&')}%`;

const VALUE_FILTER_COLUMNS = [
  ['roleAndStep', 'eagle_row.role_and_step', 'text'],
  ['groveRankOptions', 'eagle_row.grove_rank', 'int'],
  ['isGrazingOptions', 'eagle_row.is_grazing', 'boolean'],
  ['tetherStatus', 'eagle_row.tether_status', 'text'],
  ['chosenWolvesStatus', 'eagle_row.chosen_wolves_status', 'text'],
  ['reserveRank', 'eagle_row.reserve_rank', 'int'],
  ['fang', 'eagle_row.fang', 'text'],
  ['tangle', 'eagle_row.tangle', 'text'],
  ['tangleReason', 'eagle_row.tangle_reason', 'text'],
  ['otterId', 'eagle_row.otter_id', 'text'],
] as const satisfies ReadonlyArray<readonly [keyof Filters, string, 'text' | 'int' | 'boolean']>;

const NULLABLE_FILTER_COLUMNS = [
  ['approvalA', 'eagle_row.approval_a'],
  ['approvalB', 'eagle_row.approval_b'],
  ['approvalC', 'eagle_row.approval_c'],
  ['method', 'eagle_row.method'],
  ['coordinationStatus', 'eagle_row.coordination_status'],
  ['huntStatus', 'eagle_row.hunt_status'],
] as const satisfies ReadonlyArray<readonly [keyof Filters, string]>;

const BLOCKED_STATE_CONDITIONS: Readonly<Record<BlockedState, string>> = {
  [BlockedState.NOT_BLOCKED]: "eagle_row.moose_is_prevented = 'false'",
  [BlockedState.BLOCKED]: "eagle_row.moose_is_prevented = 'true'",
  [BlockedState.EMPTY]: 'eagle_row.moose_is_prevented IS NULL',
};

export const buildFilterConditions = (filters: Filters, sql: SqlParameterBinder): string[] => {
  const filterConditions: string[] = [];

  if (filters.policy !== undefined) {
    filterConditions.push(filters.policy ? 'eagle_row.has_policy' : 'NOT eagle_row.has_policy');
  }
  if (filters.polygons?.length) {
    filterConditions.push(
      `(${filters.polygons.map((polygon) => `ST_Contains(ST_GeomFromText(${sql.bind(polygonCoordinatesToWkt(polygon))}, 4326), eagle_row.moose_location)`).join(' OR ')})`,
    );
  }
  if (filters.onlyExistingSites) {
    filterConditions.push('eagle_row.moose_exists');
  }

  for (const [filter, column, columnType] of VALUE_FILTER_COLUMNS) {
    const filterValues = filters[filter];
    if (filterValues?.length) {
      filterConditions.push(`${column} = ANY(${sql.bind(filterValues)}::${columnType}[])`);
    }
  }

  if (filters.isAlternative !== undefined) {
    filterConditions.push(`eagle_row.is_alternative = ${sql.bind(filters.isAlternative)}`);
  }

  const latestEventAt = filters.latestEventAt;

  if (latestEventAt?.length) {
    if (latestEventAt[0] === 'true') {
      filterConditions.push('eagle_row.latest_event_at IS NOT NULL');
    } else if (latestEventAt[0] === 'false') {
      filterConditions.push('eagle_row.latest_event_at IS NULL');
    } else {
      filterConditions.push(
        `eagle_row.latest_event_at BETWEEN ${sql.bind(latestEventAt[0])}::timestamptz AND ${sql.bind(latestEventAt[1])}::timestamptz`,
      );
    }
  }
  if (filters.remark !== undefined) {
    filterConditions.push(`eagle_row.remark LIKE ${sql.bind(toContainsPattern(filters.remark))}`);
  }
  if (filters.clan !== undefined) {
    filterConditions.push(`eagle_row.clan LIKE ${sql.bind(toContainsPattern(filters.clan))}`);
  }
  if (isTimeCriticalFilterActive(filters)) {
    filterConditions.push(`eagle_row.is_time_critical = ${sql.bind(filters.isTimeCritical)}`);
  }

  if (filters.mooseCodes?.length) {
    filterConditions.push(
      `(${filters.mooseCodes.map((code) => `eagle_row.moose_code LIKE ${sql.bind(toContainsPattern(code))}`).join(' OR ')})`,
    );
  }

  if (filters.hasPartner !== undefined) {
    filterConditions.push(`eagle_row.moose_has_partner = ${sql.bind(filters.hasPartner)}`);
  }
  if (filters.isPrevented?.length) {
    const blockedConditions = filters.isPrevented.map(
      (blockedState) => BLOCKED_STATE_CONDITIONS[blockedState],
    );

    filterConditions.push(`(eagle_row.moose_exists AND (${blockedConditions.join(' OR ')}))`);
  }
  if (filters.hornet?.length) {
    filterConditions.push(`eagle_row.hornet_ids && ${sql.bind(filters.hornet)}::text[]`);
  }

  for (const [filter, column] of NULLABLE_FILTER_COLUMNS) {
    const filterValues = filters[filter];

    if (!filterValues?.length) continue;

    const includesNull = filterValues.includes(null);

    if (includesNull && filterValues.length === 1) {
      filterConditions.push(`${column} IS NULL`);
      continue;
    }

    const valueCondition = `${column} = ANY(${sql.bind(filterValues)}::text[])`;

    filterConditions.push(includesNull ? `(${valueCondition} OR ${column} IS NULL)` : valueCondition);
  }

  if (filters.wolfFilter?.length) {
    filterConditions.push(`eagle_row.wolf_ids && ${sql.bind(filters.wolfFilter)}::text[]`);
  }
  if (filters.hawkFilter?.length) {
    filterConditions.push(`eagle_row.hawk_ids && ${sql.bind(filters.hawkFilter)}::text[]`);
  }
  if (filters.boarFilter?.length) {
    filterConditions.push(`eagle_row.fox_boar_id = ANY(${sql.bind(filters.boarFilter)}::text[])`);
  }

  return filterConditions;
};
