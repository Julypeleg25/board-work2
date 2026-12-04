import type { PoolClient } from 'pg';
import { ALL_PARTS, DEPENDENT_PARTS, PARTS, hashOf, partHash, type Part, type PartName } from './parts';
import { insertChangeLog, type ChangeLogRow } from './change-log';

type Values = Record<string, unknown>;

export interface SyncOptions {
  /** Parts to recompute. With 'eagle', rows are also inserted and deleted, and reference changes cascade. */
  parts: PartName[];
  /** Parts whose `<part>_seq` this caller owns. */
  ownParts: PartName[];
  /** Source sequence (monitor id) recorded on the parts this caller owns. */
  seq: string | null;
  /** Write board.change_log rows for the changes. Off during the initial build. */
  log: boolean;
}

export interface SyncResult {
  examined: number;
  inserted: string[];
  updated: string[];
  deleted: string[];
  /** Eagles that exist in the source; filled only when the eagle part was computed. */
  present: string[];
  changeLogRows: number;
}

/** Reads flat rows in the same JSON form the part statements produce, optionally with the stored hashes. */
export function flatReadSql(withHashes: boolean): string {
  const columns = ALL_PARTS.flatMap((name) => PARTS[name].columns).map(
    (column) => `${column.read ?? `r.${column.name}`} AS ${column.name}`,
  );
  const hashes = [...ALL_PARTS.map((name) => `${name}_hash`), 'eagle_ref_hash'].map(
    (name) => `r.${name}::text AS ${name}`,
  );
  return `SELECT r.eagle_id, to_jsonb(x) AS v
            FROM board.eagle_row r
           CROSS JOIN LATERAL (SELECT ${[...columns, ...(withHashes ? hashes : [])].join(', ')}) x
           WHERE r.eagle_id = ANY($1::text[])`;
}
const FLAT_READ_SQL = flatReadSql(true);

const LOCK_SQL = `SELECT pg_advisory_xact_lock(lock_keys.lock_key)
  FROM (SELECT DISTINCT hashtextextended('board.eagle:' || eagle_id, 0) AS lock_key
          FROM unnest($1::text[]) eagle_id ORDER BY 1) lock_keys`;

async function computePart(client: PoolClient, part: Part, eagleIds: string[]): Promise<Map<string, Values>> {
  const computed = new Map<string, Values>();
  if (!eagleIds.length) return computed;
  const { rows } = await client.query<{ eagle_id: string; v: Values }>(
    `SELECT q.eagle_id, to_jsonb(q) - 'eagle_id' AS v FROM (${part.sql}) q`,
    [eagleIds],
  );
  for (const row of rows) if (!computed.has(row.eagle_id)) computed.set(row.eagle_id, row.v);
  return computed;
}

function recordsetColumns(parts: PartName[], withRef: boolean): string {
  const columns = parts.flatMap((name) => [
    ...PARTS[name].columns.map((column) => `${column.name} ${column.type}`),
    `${name}_hash bigint`,
  ]);
  if (withRef) columns.push('eagle_ref_hash bigint');
  return ['eagle_id text', ...columns].join(', ');
}

function assignments(parts: PartName[], options: SyncOptions, withRef: boolean): [string, string][] {
  const pairs: [string, string][] = [];
  for (const name of parts) {
    for (const column of PARTS[name].columns) pairs.push([column.name, column.write ?? `v.${column.name}`]);
    pairs.push([`${name}_hash`, `v.${name}_hash`]);
    if (options.ownParts.includes(name)) pairs.push([`${name}_seq`, '$2::bigint']);
  }
  if (withRef) pairs.push(['eagle_ref_hash', 'v.eagle_ref_hash']);
  return pairs;
}

const SELECTION_KEY_COLUMNS: [string, string][] = [
  ['fox', 'fox_id'],
  ['owl', 'fox_owl_id'],
  ['boar', 'fox_boar_id'],
  ['otter', 'otter_id'],
];
const SELECTION_KEY_ARRAYS: [string, string][] = [
  ['wolf', 'wolf_ids'],
  ['hawk', 'hawk_ids'],
  ['elephant', 'elephant_ids'],
];

/** The selection keys a flat row belongs to; the service maps them to the boards that must be recalculated. */
export function selectionKeys(row: Values, eagleId: string | null): string[] {
  const keys: string[] = [];
  for (const [prefix, column] of SELECTION_KEY_COLUMNS) if (row[column] != null) keys.push(`${prefix}:${row[column]}`);
  if (eagleId !== null) keys.push(`eagle:${eagleId}`);
  for (const [prefix, column] of SELECTION_KEY_ARRAYS)
    for (const id of (row[column] as string[] | null) ?? []) keys.push(`${prefix}:${id}`);
  return keys;
}

/**
 * Recomputes the given parts for the given eagles from the source tables, compares each part's hash with the one
 * stored on the flat row, and writes only the parts that differ. Must run inside a READ COMMITTED transaction: the
 * per-eagle advisory locks are taken first, so the source is read after any other writer of the same eagle is done.
 */
export async function syncFlat(client: PoolClient, eagleIds: string[], options: SyncOptions): Promise<SyncResult> {
  const ids = [...new Set(eagleIds)];
  const result: SyncResult = { examined: ids.length, inserted: [], updated: [], deleted: [], present: [], changeLogRows: 0 };
  if (!ids.length) return result;
  await client.query(LOCK_SQL, [ids]);

  const flat = new Map<string, Values>();
  for (const row of (await client.query<{ eagle_id: string; v: Values }>(FLAT_READ_SQL, [ids])).rows)
    flat.set(row.eagle_id, row.v);

  const computed = new Map<PartName, Map<string, Values>>();
  for (const name of options.parts) computed.set(name, await computePart(client, PARTS[name], ids));

  const withEagle = options.parts.includes('eagle');
  const refHashes = new Map<string, string>();
  if (withEagle) {
    const eagles = computed.get('eagle')!;
    const cascade: string[] = [];
    for (const [id, values] of eagles) {
      result.present.push(id);
      const refHash = hashOf(values.eagle_ref);
      refHashes.set(id, refHash);
      const old = flat.get(id);
      if (!old || old.eagle_ref_hash !== refHash) cascade.push(id);
    }
    for (const id of ids) if (!eagles.has(id) && flat.has(id)) result.deleted.push(id);
    const missingParts = DEPENDENT_PARTS.filter((name) => !options.parts.includes(name));
    for (const name of missingParts) computed.set(name, await computePart(client, PARTS[name], cascade));
  }

  // Per eagle: which parts differ from what the flat row holds.
  const inserts: Values[] = [];
  const updateGroups = new Map<string, { parts: PartName[]; withRef: boolean; rows: Values[] }>();
  const changeLog: ChangeLogRow[] = [];
  for (const id of ids) {
    const old = flat.get(id);
    if (!old && !withEagle) continue; // the eagle aggregator has not inserted this row yet; it will compute every part
    if (withEagle && !computed.get('eagle')!.has(id)) continue; // not in the source: deleted below or never existed
    const changedParts: PartName[] = [];
    const record: Values = { eagle_id: id };
    const merged: Values = { ...(old ?? {}) };
    const changedFields: string[] = [];
    for (const [name, rows] of computed) {
      const values = rows.get(id);
      if (!values) continue;
      const hash = partHash(PARTS[name], values);
      if (old && old[`${name}_hash`] === hash) continue;
      changedParts.push(name);
      record[`${name}_hash`] = hash;
      for (const column of PARTS[name].columns) {
        const value = values[column.name] ?? null;
        record[column.name] = value;
        if (old && JSON.stringify(old[column.name] ?? null) !== JSON.stringify(value)) changedFields.push(column.name);
        merged[column.name] = value;
      }
    }
    const refHash = refHashes.get(id);
    const refChanged = refHash !== undefined && (!old || old.eagle_ref_hash !== refHash);
    if (refChanged) record.eagle_ref_hash = refHash;
    if (!old) {
      inserts.push(record);
      result.inserted.push(id);
      changeLog.push({ kind: 0, eagle_id: id, operation: 'U', keys: selectionKeys(merged, id), impact: 3 });
      continue;
    }
    if (!changedParts.length && !refChanged) continue;
    const signature = `${changedParts.join(',')}|${refChanged}`;
    let group = updateGroups.get(signature);
    if (!group) updateGroups.set(signature, (group = { parts: changedParts, withRef: refChanged, rows: [] }));
    group.rows.push(record);
    if (changedFields.length) {
      result.updated.push(id);
      changeLog.push({
        kind: 0,
        eagle_id: id,
        operation: 'U',
        keys: [...new Set([...selectionKeys(merged, id), ...selectionKeys(old, null)])],
        impact: 3,
        changed_fields: changedFields.sort(),
      });
    }
  }

  if (inserts.length) {
    const pairs = assignments(ALL_PARTS, options, true);
    await client.query(
      `INSERT INTO board.eagle_row (eagle_id, ${pairs.map(([column]) => column).join(', ')})
       SELECT v.eagle_id, ${pairs.map(([, expression]) => expression).join(', ')}
         FROM jsonb_to_recordset($1::jsonb) AS v(${recordsetColumns(ALL_PARTS, true)})
       ON CONFLICT (eagle_id) DO NOTHING`,
      options.ownParts.length ? [JSON.stringify(inserts), options.seq] : [JSON.stringify(inserts)],
    );
  }
  for (const group of updateGroups.values()) {
    const pairs = assignments(group.parts, options, group.withRef);
    const usesSeq = pairs.some(([, expression]) => expression.includes('$2'));
    await client.query(
      `UPDATE board.eagle_row r SET ${pairs.map(([column, expression]) => `${column} = ${expression}`).join(', ')}
         FROM jsonb_to_recordset($1::jsonb) AS v(${recordsetColumns(group.parts, group.withRef)})
        WHERE r.eagle_id = v.eagle_id`,
      usesSeq ? [JSON.stringify(group.rows), options.seq] : [JSON.stringify(group.rows)],
    );
  }
  if (result.deleted.length) {
    await client.query('DELETE FROM board.eagle_row WHERE eagle_id = ANY($1::text[])', [result.deleted]);
    for (const id of result.deleted)
      changeLog.push({ kind: 0, eagle_id: id, operation: 'D', keys: selectionKeys(flat.get(id)!, id), impact: 3 });
  }
  if (options.log) result.changeLogRows = await insertChangeLog(client, changeLog);
  return result;
}
