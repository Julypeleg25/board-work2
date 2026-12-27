import { BlockedState, isTimeCriticalFilterActive, type Filters, type PolygonPoint } from '@herd/contract';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { FLAT_FIELD } from './query-dependencies.constants';
import type { FlatField } from './query-dependencies.types';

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
  ['roleAndStep', FLAT_FIELD.ROLE_AND_STEP, 'text'],
  ['groveRankOptions', FLAT_FIELD.GROVE_RANK, 'int'],
  ['isGrazingOptions', FLAT_FIELD.IS_GRAZING, 'boolean'],
  ['tetherStatus', FLAT_FIELD.TETHER_STATUS, 'text'],
  ['chosenWolvesStatus', FLAT_FIELD.CHOSEN_WOLVES_STATUS, 'text'],
  ['reserveRank', FLAT_FIELD.RESERVE_RANK, 'int'],
  ['fang', FLAT_FIELD.FANG, 'text'],
  ['tangle', FLAT_FIELD.TANGLE, 'text'],
  ['tangleReason', FLAT_FIELD.TANGLE_REASON, 'text'],
  ['otterId', FLAT_FIELD.OTTER_ID, 'text'],
] as const satisfies ReadonlyArray<readonly [keyof Filters, FlatField, 'text' | 'int' | 'boolean']>;

const NULLABLE_FILTER_COLUMNS = [
  ['approvalA', FLAT_FIELD.APPROVAL_A],
  ['approvalB', FLAT_FIELD.APPROVAL_B],
  ['approvalC', FLAT_FIELD.APPROVAL_C],
  ['method', FLAT_FIELD.METHOD],
  ['coordinationStatus', FLAT_FIELD.COORDINATION_STATUS],
  ['huntStatus', FLAT_FIELD.HUNT_STATUS],
] as const satisfies ReadonlyArray<readonly [keyof Filters, FlatField]>;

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
      filterConditions.push(`eagle_row.${column} = ANY(${sql.bind(filterValues)}::${columnType}[])`);
    }
  }

  if (filters.isAlternative !== undefined) {
    filterConditions.push(`eagle_row.is_alternative = ${sql.bind(filters.isAlternative)}`);
  }

  const latestEventAt = filters.latestEventAt;

  if (latestEventAt !== undefined) {
    if ('isPresent' in latestEventAt) {
      filterConditions.push(
        latestEventAt.isPresent
          ? 'eagle_row.latest_event_at IS NOT NULL'
          : 'eagle_row.latest_event_at IS NULL',
      );
    } else {
      filterConditions.push(
        `eagle_row.latest_event_at BETWEEN ${sql.bind(latestEventAt.from)}::timestamptz AND ${sql.bind(latestEventAt.to)}::timestamptz`,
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

    const filterColumn = `eagle_row.${column}`;
    const includesNull = filterValues.includes(null);

    if (includesNull && filterValues.length === 1) {
      filterConditions.push(`${filterColumn} IS NULL`);
      continue;
    }

    const valueCondition = `${filterColumn} = ANY(${sql.bind(filterValues)}::text[])`;

    filterConditions.push(includesNull ? `(${valueCondition} OR ${filterColumn} IS NULL)` : valueCondition);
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
