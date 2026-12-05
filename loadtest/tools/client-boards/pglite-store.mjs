// Client-side boards in PGlite: one table of eagle rows shared by every open board, one of board membership, and
// the board statement run locally. The service decides membership; this store groups, sorts, counts and pages.
import { Worker } from 'node:worker_threads';
import { PGlite } from '@electric-sql/pglite';
import {
  COLUMNS, COLUMN_TYPES, DEFAULT_SORT, NAME_LIST_GROUP_COLUMNS, PLAIN_GROUP_COLUMNS, SELECTED_LABEL_GROUPS,
  SORT_COLUMNS,
} from './board-columns.mjs';

const rowValueSql = (column, index) =>
  COLUMN_TYPES[column]?.endsWith('[]')
    ? `CASE WHEN json_typeof(r->${index}) = 'array' THEN array(SELECT json_array_elements_text(r->${index})) END`
    : `(r->>${index})::${COLUMN_TYPES[column] ?? 'text'}`;
// The table is shared by every board, and each board's stream sends an eagle's row on its own schedule: a row is
// replaced only by one that is not older ($2: one `asOf` per row, or $3: one for all of them).
const UPSERT_ROWS = `INSERT INTO eagle_row (${COLUMNS.join(', ')}, as_of)
SELECT ${COLUMNS.map(rowValueSql).join(', ')}, coalesce(($2::json->>(n - 1)::int)::bigint, $3::bigint)
FROM json_array_elements($1::json) WITH ORDINALITY AS incoming(r, n)
ON CONFLICT (eagle_id) DO UPDATE SET (${COLUMNS.slice(1).join(', ')}, as_of) = (${COLUMNS.slice(1).map((column) => `EXCLUDED.${column}`).join(', ')}, EXCLUDED.as_of)
WHERE eagle_row.as_of <= EXCLUDED.as_of`;
const ADD_MEMBERS = `INSERT INTO board_member (board_id, eagle_id)
SELECT $1, r->>0 FROM json_array_elements($2::json) r ON CONFLICT DO NOTHING`;
const REMOVE_MEMBERS = `DELETE FROM board_member WHERE board_id = $1 AND eagle_id IN (SELECT json_array_elements_text($2::json))`;
// A row no open board lists any more is dropped, so the table holds only what the client's boards need.
const DROP_UNLISTED_ROWS = `DELETE FROM eagle_row eagle_row WHERE eagle_row.eagle_id IN (SELECT json_array_elements_text($1::json))
  AND NOT EXISTS (SELECT 1 FROM board_member member WHERE member.eagle_id = eagle_row.eagle_id)`;

const eagleSortSql = (sort, alias) =>
  sort.field === 'EAGLE_ID'
    ? `${alias}.eagle_id ${sort.direction}`
    : `${alias}.${SORT_COLUMNS[sort.field]} ${sort.direction} NULLS LAST, ${alias}.eagle_id ASC`;

/** A row's group key, as the service's board statement computes it. Parameters are appended to `parameters`. */
const groupValueSql = (option, selection, parameters) => {
  const selected = SELECTED_LABEL_GROUPS[option];
  if (selected && selection[selected.selectionKey]?.length) {
    return `(SELECT NULLIF(string_agg(DISTINCT label.name, ', ' ORDER BY label.name), '')
       FROM unnest(eagle_row.${selected.idsColumn}) AS member(id)
       JOIN board_label label ON label.board_id = $1 AND label.kind = '${selected.labelKind}' AND label.id = member.id)`;
  }
  if (NAME_LIST_GROUP_COLUMNS[option]) return `NULLIF(array_to_string(eagle_row.${NAME_LIST_GROUP_COLUMNS[option]}, ', '), '')`;
  if (option === 'BOAR') {
    if (!selection.boarIds?.length) return `NULLIF(eagle_row.boar_name, '')`;
    parameters.push(JSON.stringify(selection.boarIds));
    return `CASE WHEN eagle_row.fox_boar_id IN (SELECT json_array_elements_text($${parameters.length}::json)) THEN NULLIF(eagle_row.boar_name, '') END`;
  }
  if (option === 'GROVE_RANK_FILTER') return 'eagle_row.grove_rank::text';
  return `eagle_row.${PLAIN_GROUP_COLUMNS[option]}`;
};

/**
 * The service's board statement over the local tables: the exact total, full group counts, groups ranked on the
 * key's bytes with the null group first, and one display limit. Returns `{ total, rows: [{ id, g0, n0, ... }] }`.
 */
export const buildLocalBoardStatement = (boardId, query, limit) => {
  const parameters = [boardId];
  const sort = query.sort ?? DEFAULT_SORT;
  const groupKeys = query.groupBy.map((_option, depth) => `g${depth}`);
  const groupExpressions = query.groupBy.map(
    (option, depth) => `${groupValueSql(option, query.selection, parameters)} AS g${depth}`,
  );
  const displayedColumns = [...new Set(['eagle_id', SORT_COLUMNS[sort.field]])];
  const tables = [
    `matching_rows AS (
  SELECT eagle_row.* FROM board_member member JOIN eagle_row eagle_row USING (eagle_id) WHERE member.board_id = $1
)`,
  ];
  if (groupKeys.length) {
    const deepest = groupKeys.length - 1;
    const counts = groupKeys.map((_key, depth) =>
      depth === deepest
        ? `leaf_row_count AS n${depth}`
        : `sum(leaf_row_count) OVER (PARTITION BY ${groupKeys.slice(0, depth + 1).join(', ')})::int AS n${depth}`,
    );
    const pathOrder = groupKeys.map((key) => `coalesce(${key}, 'null') COLLATE "C", (${key} IS NOT NULL)`);
    tables.push(`rows_with_group_keys AS MATERIALIZED (
  SELECT ${[...displayedColumns.map((column) => `eagle_row.${column}`), ...groupExpressions].join(', ')} FROM matching_rows eagle_row
), leaf_groups AS (
  SELECT ${groupKeys.join(', ')}, count(*)::int AS leaf_row_count FROM rows_with_group_keys GROUP BY ${groupKeys.join(', ')}
), group_paths AS MATERIALIZED (
  SELECT ${groupKeys.join(', ')}, ${counts.join(', ')},
    row_number() OVER (ORDER BY ${pathOrder.join(', ')}) AS group_path_rank
  FROM leaf_groups
)`);
  }
  const sameKey = (key) =>
    `coalesce(board_row.${key}, '') = coalesce(group_path.${key}, '') AND (board_row.${key} IS NULL) = (group_path.${key} IS NULL)`;
  const source = groupKeys.length
    ? `rows_with_group_keys board_row JOIN group_paths group_path ON ${groupKeys.map(sameKey).join(' AND ')}`
    : 'matching_rows board_row';
  const order = [...(groupKeys.length ? ['group_path.group_path_rank'] : []), eagleSortSql(sort, 'board_row')];
  const columns = [
    'board_row.eagle_id AS id',
    ...groupKeys.flatMap((key, depth) => [`board_row.${key}`, `group_path.n${depth}`]),
  ];
  parameters.push(limit);
  return {
    sql: `WITH ${tables.join(',\n')}
SELECT (SELECT count(*) FROM matching_rows)::int AS total,
       (SELECT coalesce(json_agg(displayed_row), '[]'::json)
          FROM (SELECT ${columns.join(', ')} FROM ${source} ORDER BY ${order.join(', ')} LIMIT $${parameters.length}) displayed_row) AS rows`,
    parameters,
  };
};

export class PgliteBoardStore {
  static async create() {
    const store = new PgliteBoardStore();
    store.db = await PGlite.create();
    await store.db.exec(`
      CREATE TABLE eagle_row (${COLUMNS.map((column) => `${column} ${COLUMN_TYPES[column] ?? 'text'}`).join(', ')}, as_of bigint NOT NULL, PRIMARY KEY (eagle_id));
      CREATE TABLE board_member (board_id text NOT NULL, eagle_id text NOT NULL, PRIMARY KEY (board_id, eagle_id));
      CREATE INDEX ON board_member (eagle_id);
      CREATE TABLE board_label (board_id text NOT NULL, kind text NOT NULL, id text NOT NULL, name text NOT NULL);
      CREATE INDEX ON board_label (board_id, kind, id);`);
    return store;
  }

  /** Applies one message of the `boardRows` stream. */
  async applyEvent(boardId, event) {
    await this.db.transaction(async (transaction) => {
      if (event.kind === 'snapshot' && event.reset) {
        await transaction.query('DELETE FROM board_member WHERE board_id = $1', [boardId]);
      }
      // A snapshot starts with the board's labels; a changes message carries them when a selected name changed.
      if ((event.kind === 'snapshot' && event.reset) || event.labels) {
        await transaction.query('DELETE FROM board_label WHERE board_id = $1', [boardId]);
        for (const kind of ['wolves', 'hawks']) {
          for (const [id, name] of event.labels?.[kind] ?? []) {
            await transaction.query('INSERT INTO board_label VALUES ($1, $2, $3, $4)', [boardId, kind, id, name]);
          }
        }
      }
      if (event.rows !== '[]') {
        await transaction.query(UPSERT_ROWS, [event.rows, JSON.stringify(event.rowAsOf ?? []), event.asOf ?? null]);
        await transaction.query(ADD_MEMBERS, [boardId, event.rows]);
      }
      if (event.removedIds?.length) {
        const removedIds = JSON.stringify(event.removedIds);
        await transaction.query(REMOVE_MEMBERS, [boardId, removedIds]);
        await transaction.query(DROP_UNLISTED_ROWS, [removedIds]);
      }
    });
  }

  /** The board as the service's statement returns it: `{ total, rows }` for the tree assembler. */
  async readBoard(boardId, query, limit) {
    const statement = buildLocalBoardStatement(boardId, query, limit);
    return (await this.db.query(statement.sql, statement.parameters)).rows[0];
  }

  /** One page of an ungrouped board's eagle ids, without totals or group counts. */
  async readPage(boardId, sort, offset, limit) {
    const { rows } = await this.db.query(
      `SELECT eagle_row.eagle_id FROM board_member member JOIN eagle_row eagle_row USING (eagle_id)
        WHERE member.board_id = $1 ORDER BY ${eagleSortSql(sort ?? DEFAULT_SORT, 'eagle_row')} LIMIT $2 OFFSET $3`,
      [boardId, limit, offset],
    );
    return rows.map((row) => row.eagle_id);
  }

  async countRows() {
    const { rows } = await this.db.query(
      `SELECT (SELECT count(*) FROM eagle_row)::int AS eagles, (SELECT count(*) FROM board_member)::int AS members,
              (pg_total_relation_size('eagle_row') + pg_total_relation_size('board_member'))::int AS bytes`,
    );
    return rows[0];
  }

  close() {
    return this.db.close();
  }
}

/** The same store in a worker thread: every method returns a promise and none holds up the calling thread. */
export class PgliteBoardStoreWorker {
  static create() {
    const store = new PgliteBoardStoreWorker();
    store.calls = new Map();
    store.nextCallId = 0;
    store.worker = new Worker(new URL('./pglite-worker.mjs', import.meta.url));
    return new Promise((resolve, reject) => {
      store.worker.once('error', reject);
      store.worker.on('message', (message) => {
        if (message.ready) return resolve(store);
        const call = store.calls.get(message.id);
        store.calls.delete(message.id);
        if (message.error) call.reject(new Error(message.error));
        else call.resolve(message.result);
      });
    });
  }

  call(method, args) {
    return new Promise((resolve, reject) => {
      this.nextCallId += 1;
      this.calls.set(this.nextCallId, { resolve, reject });
      this.worker.postMessage({ id: this.nextCallId, method, args });
    });
  }

  applyEvent(boardId, event) {
    return this.call('applyEvent', [boardId, event]);
  }

  readBoard(boardId, query, limit) {
    return this.call('readBoard', [boardId, query, limit]);
  }

  readPage(boardId, sort, offset, limit) {
    return this.call('readPage', [boardId, sort, offset, limit]);
  }

  countRows() {
    return this.call('countRows', []);
  }

  close() {
    return this.worker.terminate();
  }
}
