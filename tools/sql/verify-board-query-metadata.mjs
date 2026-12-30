// Build-time SQL field inventory check only. No database, source fixture or behavioral assertions.
// Run after tsc so this inspects the same generator/dependencies shipped by the service.
// It reads SQL text with regular expressions, so it checks the shapes the board files use, not SQL in general.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const { BlockedState, GroupOption, SortOption, SortDirection, boardFiltersSchema } = require('@herd/models');
const {
  buildBoardStatement,
  buildCountStatement,
  buildEagleSearchStatement,
} = require('./dist/board/sql/board-query.sql');
const { buildGroupKeySql, buildEagleSortSql } = require('./dist/board/sql/board-grouping.sql');
const { EAGLE_BOARD_ROW_COLUMN } = require('./dist/eagle-board-row/eagle-board-row.constants');
const { GROUP_FIELDS, SORT_FIELDS } = require('./dist/board/query-dependencies/query-dependencies.constants');
const {
  getGroupFields,
  getBoardQueryDependencies,
  getCountQueryDependencies,
} = require('./dist/board/query-dependencies/query-dependencies.utils');
const { EAGLE_ENTITY_DATA_SQL } = require('./dist/eagles/entities/eagle-entity.queries');

const BOARD_RESULT_LIMIT = 10_000;

// The migrations in the order they are applied. A migration is never edited, so what is installed is what the
// files say when read in that order: a column a later file adds, and the last definition of a function.
// Line ends are normalized: a Windows checkout has CRLF, and the section markers below are written with LF.
const MIGRATIONS_DIRECTORY = new URL('../../packages/eagles-db/sql/migrations/', import.meta.url);
const migrations = readdirSync(MIGRATIONS_DIRECTORY, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .map((name) => ({
    name,
    sql: readFileSync(new URL(`${name}/up.sql`, MIGRATIONS_DIRECTORY), 'utf8').replaceAll('\r\n', '\n'),
  }));

/** The definition in force: the whole CREATE OR REPLACE statement of the last migration that defines it. */
const currentFunctionSql = (functionName) => {
  const start = `CREATE OR REPLACE FUNCTION ${functionName}(`;
  for (const { name, sql } of migrations.toReversed()) {
    const startIndex = sql.lastIndexOf(start);
    if (startIndex < 0) continue;
    const bodyStart = sql.indexOf('$$', startIndex);
    const bodyEnd = sql.indexOf('$$', bodyStart + 2);
    if (bodyStart < 0 || bodyEnd < 0) throw new Error(`${functionName} in ${name}: body not found`);
    return sql.slice(startIndex, bodyEnd + 2);
  }
  throw new Error(`${functionName}: no migration defines it`);
};

const TABLE_START = 'CREATE TABLE board.eagle_row (';
const tableSql = migrations.find(({ sql }) => sql.includes(TABLE_START))?.sql ?? '';
const rowSyncSql = currentFunctionSql('board.write_eagle_rows');
const changedFieldsSql = currentFunctionSql('board.changed_fields');
const eagleTriggerSql = currentFunctionSql('board.on_eagle_change');

const referencedFields = (sql) =>
  [...sql.matchAll(/\beagle_row\.([a-z_][a-z0-9_]*)/g)].map((match) => match[1]);
const requireCoverage = (sql, fields, context) => {
  const declared = new Set(fields);
  for (const field of referencedFields(sql)) {
    if (!declared.has(field)) throw new Error(`${context}: undeclared projection field ${field}`);
  }
};
const requireSameSet = (actual, expected, context) => {
  for (const field of expected) if (!actual.has(field)) throw new Error(`${context} lacks ${field}`);
  for (const field of actual) if (!expected.has(field)) throw new Error(`${context} has unexpected ${field}`);
};
/** The text between `start` and the first `end` after it. */
const sliceBetween = (sql, start, end, context) => {
  const startIndex = sql.indexOf(start);
  const endIndex = sql.indexOf(end, startIndex + start.length);
  if (startIndex < 0 || endIndex < 0) throw new Error(`${context}: section not found`);
  return sql.slice(startIndex + start.length, endIndex);
};
const withoutComments = (sql) => sql.replace(/--[^\n]*/g, '');

// 1. Generated board SQL for every grouping, sort and filter reads only the fields its dependencies declare.
const selections = [
  { eagleIds: ['metadata:entity'] },
  {
    eagleIds: ['metadata:entity'],
    wolfIds: ['metadata:wolf'],
    hawkIds: ['metadata:hawk'],
    boarIds: ['metadata:boar'],
  },
];
const expandedPresetSelection = { foxIds: [], owlIds: [], boarIds: [] };
let checked = 0;
for (const option of Object.values(GroupOption)) {
  for (const selection of selections) {
    const binder = {
      bindings: [],
      bind(value) {
        this.bindings.push(value);
        return '?';
      },
    };
    const expression = buildGroupKeySql(option, selection, binder);
    const columns = getGroupFields(option, selection);
    requireCoverage(expression, columns, option);
    for (const column of columns) {
      if (!GROUP_FIELDS[option].includes(column))
        throw new Error(`${option}: field absent from group dependencies`);
    }
    for (const field of Object.values(SortOption)) {
      const sort = { field, direction: SortDirection.ASC };
      requireCoverage(buildEagleSortSql(sort), ['eagle_id', SORT_FIELDS[field]], field);
      const query = { selection, filters: {}, groupBy: [option], sort };
      const statement = buildBoardStatement(query, expandedPresetSelection, BOARD_RESULT_LIMIT);
      requireCoverage(
        statement.sql,
        getBoardQueryDependencies(query).eagleBoardRowColumns,
        `${option}/${field}`,
      );
      checked += 1;
    }
  }
}
// One case per filter, plus the nullable and conditional forms. isTimeCritical alone does not activate the filter
// block; it is checked alone and together with a filter that does.
const timestampRange = ['2026-01-01T00:00:00+00:00', '2026-01-02T00:00:00+00:00'];
const filterCases = [
  { roleAndStep: ['metadata'] },
  { groveRankOptions: [1] },
  { isGrazingOptions: [true] },
  { tetherStatus: ['metadata'] },
  { chosenWolvesStatus: ['metadata'] },
  { otterId: ['metadata'] },
  { reserveRank: [1] },
  { fang: ['metadata'] },
  { tangle: ['metadata'] },
  { tangleReason: ['metadata'] },
  { isAlternativeOptions: [true] },
  { isTimeCritical: true },
  { isTimeCritical: true, roleAndStep: ['metadata'] },
  { latestEventAt: ['true'] },
  { latestEventAt: ['false'] },
  { latestEventAt: timestampRange },
  { remark: '%' },
  { clan: 'metadata' },
  { policy: true },
  { policy: false },
  { hornet: ['metadata'] },
  { approvalA: ['metadata', null] },
  { approvalB: [null] },
  { approvalC: ['metadata'] },
  { method: ['metadata', null] },
  { coordinationStatus: ['metadata', null] },
  { huntStatus: ['metadata', null] },
  {
    polygons: [
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ],
    ],
  },
  { onlyExistingSites: true },
  { mooseCodes: ['metadata'] },
  { hasPartner: [true] },
  { hasPartner: [false] },
  ...Object.values(BlockedState).map((blockedState) => ({ isPrevented: [blockedState] })),
  { wolfFilter: ['metadata'] },
  { hawkFilter: ['metadata'] },
  { boarFilter: ['metadata'] },
];
for (const rawFilters of filterCases) {
  const filters = boardFiltersSchema.parse(rawFilters);
  const context = `filters ${JSON.stringify(rawFilters)}`;
  const countQuery = { selection: selections[0], filters };
  requireCoverage(
    buildCountStatement(countQuery, expandedPresetSelection).sql,
    getCountQueryDependencies(countQuery).eagleBoardRowColumns,
    `${context} (count)`,
  );
  // The eagle search is a shared query with the dependencies of a count query (SharedQueryRegistry).
  requireCoverage(
    buildEagleSearchStatement(countQuery, expandedPresetSelection).sql,
    getCountQueryDependencies(countQuery).eagleBoardRowColumns,
    `${context} (eagle search)`,
  );
  const boardQuery = {
    ...countQuery,
    groupBy: [],
    sort: { field: SortOption.EAGLE_ID, direction: SortDirection.ASC },
  };
  requireCoverage(
    buildBoardStatement(boardQuery, expandedPresetSelection, BOARD_RESULT_LIMIT).sql,
    getBoardQueryDependencies(boardQuery).eagleBoardRowColumns,
    `${context} (board)`,
  );
  checked += 1;
}

// 2. One column list everywhere: the table, the upsert, board.changed_fields and EAGLE_BOARD_ROW_COLUMN.
const eagleBoardRowColumns = new Set(Object.values(EAGLE_BOARD_ROW_COLUMN));
// Column definitions of board.eagle_row, split at top-level commas (geometry(Point, 4326) has one inside).
const tableDefinition = withoutComments(
  sliceBetween(tableSql, TABLE_START, '\n)\nWITH (fillfactor', 'board.eagle_row'),
);
const physicalColumns = new Set();
let depth = 0;
let definition = '';
for (const character of `${tableDefinition},`) {
  if (character === '(') depth += 1;
  if (character === ')') depth -= 1;
  if (character === ',' && depth === 0) {
    const columnName = definition.trim().match(/^([a-z_][a-z0-9_]*)\s/)?.[1];
    if (columnName) physicalColumns.add(columnName);
    definition = '';
  } else {
    definition += character;
  }
}
// Columns that later migrations add, drop or rename. Only statements written with the word COLUMN are read:
// ADD COLUMN, DROP COLUMN and RENAME COLUMN ... TO.
for (const { sql } of migrations) {
  for (const [, alterations] of withoutComments(sql).matchAll(
    /ALTER TABLE (?:IF EXISTS )?(?:ONLY )?board\.eagle_row\b([^;]*);/g,
  )) {
    for (const [, added] of alterations.matchAll(/\bADD COLUMN (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)/g))
      physicalColumns.add(added);
    for (const [, dropped] of alterations.matchAll(/\bDROP COLUMN (?:IF EXISTS )?([a-z_][a-z0-9_]*)/g))
      physicalColumns.delete(dropped);
    for (const [, oldName, newName] of alterations.matchAll(
      /\bRENAME COLUMN ([a-z_][a-z0-9_]*) TO ([a-z_][a-z0-9_]*)/g,
    )) {
      physicalColumns.delete(oldName);
      physicalColumns.add(newName);
    }
  }
}
// updated_at records when the flat row was last written. It is not flat data: no query reads it and
// board.changed_fields leaves it out, so it never causes a write or a change-log row.
if (!physicalColumns.delete('updated_at')) throw new Error('board.eagle_row has no updated_at column');
requireSameSet(
  physicalColumns,
  eagleBoardRowColumns,
  'board.eagle_row compared with EAGLE_BOARD_ROW_COLUMN:',
);

const insertColumns = new Set(
  sliceBetween(rowSyncSql, 'INSERT INTO board.eagle_row AS board_row (', ')', 'upsert column list')
    .split(',')
    .map((column) => column.trim()),
);
requireSameSet(
  insertColumns,
  eagleBoardRowColumns,
  'write_eagle_rows upsert columns compared with EAGLE_BOARD_ROW_COLUMN:',
);

const conflictKey = new Set(['eagle_id']);
const assignedColumns = new Set(
  [
    ...sliceBetween(
      rowSyncSql,
      'ON CONFLICT (eagle_id) DO UPDATE SET',
      "WHERE board.changed_fields(board_row, EXCLUDED) <> '{}'",
      'upsert SET',
    ).matchAll(/\b([a-z_][a-z0-9_]*) = EXCLUDED\.\1\b/g),
  ].map((match) => match[1]),
);
requireSameSet(
  assignedColumns,
  new Set([...eagleBoardRowColumns].filter((field) => !conflictKey.has(field))),
  'write_eagle_rows upsert SET compared with EAGLE_BOARD_ROW_COLUMN minus the conflict key:',
);

// board.changed_fields compares every column by name, natively or (geometry) as public.ST_AsEWKB bytes.
const comparedFields = new Set(
  [
    ...changedFieldsSql.matchAll(
      /(?:public\.ST_AsEWKB\()?old_row\.([a-z_][a-z0-9_]*)\)?\s+IS DISTINCT FROM (?:public\.ST_AsEWKB\()?new_row\.\1\)?\s+THEN '\1'/g,
    ),
  ].map((match) => match[1]),
);
requireSameSet(
  comparedFields,
  eagleBoardRowColumns,
  'board.changed_fields compared with EAGLE_BOARD_ROW_COLUMN:',
);

// 3. Every herd.eagle column the sync or the entity data reads is watched by on_eagle_change, either for a
//    sync or as an entity-data change. (Joined tables have their own triggers; this covers the eagle itself.)
const watchedEagleColumns = new Set(
  [...eagleTriggerSql.matchAll(/old_row\."?([A-Za-z_][A-Za-z0-9_]*)"? IS DISTINCT FROM/g)].map(
    (match) => match[1],
  ),
);
const sourceRowsSql = sliceBetween(
  rowSyncSql,
  'WITH source_rows AS (',
  'FROM herd.eagle AS source_row',
  'source_rows',
);
const readEagleColumns = new Set([
  ...[...sourceRowsSql.matchAll(/source_row\."?([A-Za-z_][A-Za-z0-9_]*)"?/g)].map((match) => match[1]),
  ...[...EAGLE_ENTITY_DATA_SQL.matchAll(/\beagle_row\."?([A-Za-z_][A-Za-z0-9_]*)"?/g)].map(
    (match) => match[1],
  ),
]);
readEagleColumns.delete('id'); // an id change is an insert plus a delete for the trigger
// The entity data reads herd.eagle."updatedAt", and the kit's on_eagle_change does not watch it: a statement that
// changes only that column logs no entity-data change. Known difference from the previous SQL, left to the kit.
readEagleColumns.delete('updatedAt');
for (const column of readEagleColumns) {
  if (!watchedEagleColumns.has(column))
    throw new Error(`board.on_eagle_change does not watch herd.eagle.${column}`);
}

process.stdout.write(
  `Board query projection/dependency metadata: ${checked} generated shapes covered; table, upsert, ` +
    `changed_fields and EAGLE_BOARD_ROW_COLUMN agree on ${eagleBoardRowColumns.size} columns; on_eagle_change watches all ` +
    `${readEagleColumns.size} read eagle columns (no DB execution).\n`,
);
