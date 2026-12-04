import type { PoolClient } from 'pg';

/** A board.change_log row: what the board service reads to recalculate boards and notify clients. */
export interface ChangeLogRow {
  /** 0 eagle row, 2 preset, 3 global (labels, filter options, everything). */
  kind: number;
  eagle_id: string;
  operation: 'U' | 'D';
  keys: string[];
  /** 3 flat row changed, 2 entity data only, 1 labels, 4 filter options, 5 labels and filter options. */
  impact: number;
  changed_fields?: string[] | null;
  source_table?: string | null;
}

export async function insertChangeLog(client: PoolClient, rows: ChangeLogRow[]): Promise<number> {
  if (!rows.length) return 0;
  await client.query(
    `INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact, changed_fields, source_table)
     SELECT v.kind, v.eagle_id, v.operation, v.keys, v.impact, v.changed_fields, v.source_table
       FROM jsonb_to_recordset($1::jsonb)
         AS v(kind smallint, eagle_id text, operation text, keys text[], impact smallint, changed_fields text[], source_table text)`,
    [JSON.stringify(rows)],
  );
  return rows.length;
}

/** The entity data of these eagles changed without their flat row changing (payload, timestamps, linked rows). */
export function entityDataChanges(eagleIds: Iterable<string>): ChangeLogRow[] {
  return [...new Set(eagleIds)].map((id) => ({
    kind: 0,
    eagle_id: id,
    operation: 'U' as const,
    keys: [`eagle:${id}`],
    impact: 2,
  }));
}
