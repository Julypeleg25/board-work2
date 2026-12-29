import { BlockedState, type BoardFilters, type PolygonPoint } from '@herd/models';
import { isTimeCriticalFilterActive } from '@herd/utils';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { WGS84_SRID } from './board-sql.constants';
import { EAGLE_BOARD_ROW_COLUMN } from '../../eagle-board-row/eagle-board-row.constants';
import type { EagleBoardRowColumn } from '../../eagle-board-row/eagle-board-row.types';
import type { LatestEventAtFilter, NullableFilterColumn, ValueFilterColumn } from './board-filters.sql.types';

const polygonCoordinatesToWkt = (corners: readonly PolygonPoint[]): string => {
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
  ['roleAndStep', EAGLE_BOARD_ROW_COLUMN.ROLE_AND_STEP, 'text'],
  ['groveRankOptions', EAGLE_BOARD_ROW_COLUMN.GROVE_RANK, 'int'],
  ['isGrazingOptions', EAGLE_BOARD_ROW_COLUMN.IS_GRAZING, 'boolean'],
  ['tetherStatus', EAGLE_BOARD_ROW_COLUMN.TETHER_STATUS, 'text'],
  ['chosenWolvesStatus', EAGLE_BOARD_ROW_COLUMN.CHOSEN_WOLVES_STATUS, 'text'],
  ['reserveRank', EAGLE_BOARD_ROW_COLUMN.RESERVE_RANK, 'int'],
  ['fang', EAGLE_BOARD_ROW_COLUMN.FANG, 'text'],
  ['tangle', EAGLE_BOARD_ROW_COLUMN.TANGLE, 'text'],
  ['tangleReason', EAGLE_BOARD_ROW_COLUMN.TANGLE_REASON, 'text'],
  ['otterId', EAGLE_BOARD_ROW_COLUMN.OTTER_ID, 'text'],
  ['boarFilter', EAGLE_BOARD_ROW_COLUMN.FOX_BOAR_ID, 'text'],
] as const satisfies readonly ValueFilterColumn[];

const NULLABLE_FILTER_COLUMNS = [
  ['approvalA', EAGLE_BOARD_ROW_COLUMN.APPROVAL_A],
  ['approvalB', EAGLE_BOARD_ROW_COLUMN.APPROVAL_B],
  ['approvalC', EAGLE_BOARD_ROW_COLUMN.APPROVAL_C],
  ['method', EAGLE_BOARD_ROW_COLUMN.METHOD],
  ['coordinationStatus', EAGLE_BOARD_ROW_COLUMN.COORDINATION_STATUS],
  ['huntStatus', EAGLE_BOARD_ROW_COLUMN.HUNT_STATUS],
] as const satisfies readonly NullableFilterColumn[];

const BLOCKED_STATE_CONDITIONS: Readonly<Record<BlockedState, string>> = {
  [BlockedState.NOT_BLOCKED]: `eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_IS_PREVENTED} = 'false'`,
  [BlockedState.BLOCKED]: `eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_IS_PREVENTED} = 'true'`,
  [BlockedState.EMPTY]: `eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_IS_PREVENTED} IS NULL`,
};

const buildLatestEventAtCondition = (
  latestEventAt: LatestEventAtFilter,
  parameters: SqlParameterBinder,
): string => {
  const column = `eagle_row.${EAGLE_BOARD_ROW_COLUMN.LATEST_EVENT_AT}`;

  if ('isPresent' in latestEventAt) {
    return latestEventAt.isPresent ? `${column} IS NOT NULL` : `${column} IS NULL`;
  }

  return `${column} BETWEEN ${parameters.bind(latestEventAt.from)}::timestamptz AND ${parameters.bind(latestEventAt.to)}::timestamptz`;
};

const buildNullableFilterCondition = (
  field: EagleBoardRowColumn,
  filterValues: readonly (string | null)[],
  parameters: SqlParameterBinder,
): string => {
  const column = `eagle_row.${field}`;
  const isNullIncluded = filterValues.includes(null);

  if (isNullIncluded && filterValues.length === 1) return `${column} IS NULL`;

  const valueCondition = `${column} = ANY(${parameters.bind(filterValues)}::text[])`;

  return isNullIncluded ? `(${valueCondition} OR ${column} IS NULL)` : valueCondition;
};

export const buildFilterConditions = (filters: BoardFilters, parameters: SqlParameterBinder): string[] => {
  const filterConditions: string[] = [];

  if (filters.policy !== undefined) {
    filterConditions.push(
      filters.policy
        ? `eagle_row.${EAGLE_BOARD_ROW_COLUMN.HAS_POLICY}`
        : `NOT eagle_row.${EAGLE_BOARD_ROW_COLUMN.HAS_POLICY}`,
    );
  }
  if (filters.polygons?.length) {
    filterConditions.push(
      `(${filters.polygons.map((polygon) => `ST_Contains(ST_GeomFromText(${parameters.bind(polygonCoordinatesToWkt(polygon))}, ${WGS84_SRID}), eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_LOCATION})`).join(' OR ')})`,
    );
  }
  if (filters.onlyExistingSites) {
    filterConditions.push(`eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_EXISTS}`);
  }

  for (const [filter, field, columnType] of VALUE_FILTER_COLUMNS) {
    const filterValues = filters[filter];

    if (filterValues?.length) {
      filterConditions.push(`eagle_row.${field} = ANY(${parameters.bind(filterValues)}::${columnType}[])`);
    }
  }

  if (filters.isAlternativeOptions !== undefined) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.IS_ALTERNATIVE} = ${parameters.bind(filters.isAlternativeOptions)}`,
    );
  }
  if (filters.latestEventAt !== undefined) {
    filterConditions.push(buildLatestEventAtCondition(filters.latestEventAt, parameters));
  }
  if (filters.remark !== undefined) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.REMARK} LIKE ${parameters.bind(toContainsPattern(filters.remark))}`,
    );
  }
  if (filters.clan !== undefined) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.CLAN} LIKE ${parameters.bind(toContainsPattern(filters.clan))}`,
    );
  }
  if (filters.isTimeCritical !== undefined && isTimeCriticalFilterActive(filters)) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.IS_TIME_CRITICAL} = ${parameters.bind(filters.isTimeCritical)}`,
    );
  }
  if (filters.mooseCodes?.length) {
    filterConditions.push(
      `(${filters.mooseCodes.map((code) => `eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_CODE} LIKE ${parameters.bind(toContainsPattern(code))}`).join(' OR ')})`,
    );
  }
  if (filters.hasPartner !== undefined) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_HAS_PARTNER} = ${parameters.bind(filters.hasPartner)}`,
    );
  }
  if (filters.isPrevented?.length) {
    const blockedConditions = filters.isPrevented.map(
      (blockedState) => BLOCKED_STATE_CONDITIONS[blockedState],
    );

    filterConditions.push(
      `(eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_EXISTS} AND (${blockedConditions.join(' OR ')}))`,
    );
  }
  if (filters.hornet?.length) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.HORNET_IDS} && ${parameters.bind(filters.hornet)}::text[]`,
    );
  }

  for (const [filter, field] of NULLABLE_FILTER_COLUMNS) {
    const filterValues = filters[filter];

    if (filterValues?.length) {
      filterConditions.push(buildNullableFilterCondition(field, filterValues, parameters));
    }
  }

  if (filters.wolfFilter?.length) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.WOLF_IDS} && ${parameters.bind(filters.wolfFilter)}::text[]`,
    );
  }
  if (filters.hawkFilter?.length) {
    filterConditions.push(
      `eagle_row.${EAGLE_BOARD_ROW_COLUMN.HAWK_IDS} && ${parameters.bind(filters.hawkFilter)}::text[]`,
    );
  }

  return filterConditions;
};
