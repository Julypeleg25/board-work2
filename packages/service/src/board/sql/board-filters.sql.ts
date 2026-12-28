import { BlockedState, type BoardFilters, type PolygonPoint } from '@herd/models';
import { isTimeCriticalFilterActive } from '@herd/utils';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { WGS84_SRID } from '../query/board-query.constants';
import { FLAT_FIELD } from '../query-dependencies/query-dependencies.constants';
import type { FlatField } from '../query-dependencies/query-dependencies.types';
import type { LatestEventAtFilter, NullableFilterColumn, ValueFilterColumn } from './board-filters.sql.types';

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
  ['boarFilter', FLAT_FIELD.FOX_BOAR_ID, 'text'],
] as const satisfies readonly ValueFilterColumn[];

const NULLABLE_FILTER_COLUMNS = [
  ['approvalA', FLAT_FIELD.APPROVAL_A],
  ['approvalB', FLAT_FIELD.APPROVAL_B],
  ['approvalC', FLAT_FIELD.APPROVAL_C],
  ['method', FLAT_FIELD.METHOD],
  ['coordinationStatus', FLAT_FIELD.COORDINATION_STATUS],
  ['huntStatus', FLAT_FIELD.HUNT_STATUS],
] as const satisfies readonly NullableFilterColumn[];

const BLOCKED_STATE_CONDITIONS: Readonly<Record<BlockedState, string>> = {
  [BlockedState.NOT_BLOCKED]: `eagle_row.${FLAT_FIELD.MOOSE_IS_PREVENTED} = 'false'`,
  [BlockedState.BLOCKED]: `eagle_row.${FLAT_FIELD.MOOSE_IS_PREVENTED} = 'true'`,
  [BlockedState.EMPTY]: `eagle_row.${FLAT_FIELD.MOOSE_IS_PREVENTED} IS NULL`,
};

const buildLatestEventAtCondition = (
  latestEventAt: LatestEventAtFilter,
  parameters: SqlParameterBinder,
): string => {
  const column = `eagle_row.${FLAT_FIELD.LATEST_EVENT_AT}`;

  if ('isPresent' in latestEventAt) {
    return latestEventAt.isPresent ? `${column} IS NOT NULL` : `${column} IS NULL`;
  }

  return `${column} BETWEEN ${parameters.bind(latestEventAt.from)}::timestamptz AND ${parameters.bind(latestEventAt.to)}::timestamptz`;
};

const buildNullableFilterCondition = (
  field: FlatField,
  filterValues: readonly (string | null)[],
  parameters: SqlParameterBinder,
): string => {
  const column = `eagle_row.${field}`;
  const includesNull = filterValues.includes(null);

  if (includesNull && filterValues.length === 1) return `${column} IS NULL`;

  const valueCondition = `${column} = ANY(${parameters.bind(filterValues)}::text[])`;

  return includesNull ? `(${valueCondition} OR ${column} IS NULL)` : valueCondition;
};

export const buildFilterConditions = (filters: BoardFilters, parameters: SqlParameterBinder): string[] => {
  const filterConditions: string[] = [];

  if (filters.policy !== undefined) {
    filterConditions.push(
      filters.policy ? `eagle_row.${FLAT_FIELD.HAS_POLICY}` : `NOT eagle_row.${FLAT_FIELD.HAS_POLICY}`,
    );
  }
  if (filters.polygons?.length) {
    filterConditions.push(
      `(${filters.polygons.map((polygon) => `ST_Contains(ST_GeomFromText(${parameters.bind(polygonCoordinatesToWkt(polygon))}, ${WGS84_SRID}), eagle_row.${FLAT_FIELD.MOOSE_LOCATION})`).join(' OR ')})`,
    );
  }
  if (filters.onlyExistingSites) {
    filterConditions.push(`eagle_row.${FLAT_FIELD.MOOSE_EXISTS}`);
  }

  for (const [filter, field, columnType] of VALUE_FILTER_COLUMNS) {
    const filterValues = filters[filter];

    if (filterValues?.length) {
      filterConditions.push(`eagle_row.${field} = ANY(${parameters.bind(filterValues)}::${columnType}[])`);
    }
  }

  if (filters.isAlternative !== undefined) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.IS_ALTERNATIVE} = ${parameters.bind(filters.isAlternative)}`,
    );
  }
  if (filters.latestEventAt !== undefined) {
    filterConditions.push(buildLatestEventAtCondition(filters.latestEventAt, parameters));
  }
  if (filters.remark !== undefined) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.REMARK} LIKE ${parameters.bind(toContainsPattern(filters.remark))}`,
    );
  }
  if (filters.clan !== undefined) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.CLAN} LIKE ${parameters.bind(toContainsPattern(filters.clan))}`,
    );
  }
  if (filters.isTimeCritical !== undefined && isTimeCriticalFilterActive(filters)) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.IS_TIME_CRITICAL} = ${parameters.bind(filters.isTimeCritical)}`,
    );
  }
  if (filters.mooseCodes?.length) {
    filterConditions.push(
      `(${filters.mooseCodes.map((code) => `eagle_row.${FLAT_FIELD.MOOSE_CODE} LIKE ${parameters.bind(toContainsPattern(code))}`).join(' OR ')})`,
    );
  }
  if (filters.hasPartner !== undefined) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.MOOSE_HAS_PARTNER} = ${parameters.bind(filters.hasPartner)}`,
    );
  }
  if (filters.isPrevented?.length) {
    const blockedConditions = filters.isPrevented.map(
      (blockedState) => BLOCKED_STATE_CONDITIONS[blockedState],
    );

    filterConditions.push(`(eagle_row.${FLAT_FIELD.MOOSE_EXISTS} AND (${blockedConditions.join(' OR ')}))`);
  }
  if (filters.hornet?.length) {
    filterConditions.push(`eagle_row.${FLAT_FIELD.HORNET_IDS} && ${parameters.bind(filters.hornet)}::text[]`);
  }

  for (const [filter, field] of NULLABLE_FILTER_COLUMNS) {
    const filterValues = filters[filter];

    if (filterValues?.length) {
      filterConditions.push(buildNullableFilterCondition(field, filterValues, parameters));
    }
  }

  if (filters.wolfFilter?.length) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.WOLF_IDS} && ${parameters.bind(filters.wolfFilter)}::text[]`,
    );
  }
  if (filters.hawkFilter?.length) {
    filterConditions.push(
      `eagle_row.${FLAT_FIELD.HAWK_IDS} && ${parameters.bind(filters.hawkFilter)}::text[]`,
    );
  }

  return filterConditions;
};
