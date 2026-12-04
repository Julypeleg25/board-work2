import type { Pool, PoolClient } from 'pg';

export interface MonitorRow {
  id: number;
  rowId: string | null;
  op: string;
}

/**
 * Reads a `<table>_monitor` journal in id order and keeps the aggregator's cursor.
 *
 * Monitor ids come from a sequence, so they can commit out of order: a row with a lower id may appear after a
 * higher one was read. Rows above a missing id are still processed at once, but the cursor stops below the gap and
 * the window above it is re-read until the gap fills, or until every transaction that was open when the gap was
 * first seen has ended (a rolled-back transaction leaves a permanent gap).
 */
export class MonitorReader {
  private cursor = 0;
  private highWater = 0;
  private readonly processedAboveCursor = new Set<number>();
  private gap?: { start: number; firstSeenAt: number; writersBelow: bigint };
  private oldestWriterBeforeRead?: bigint;

  constructor(
    private readonly entity: string,
    private readonly monitorTable: string,
    private readonly batchSize: number,
    private readonly gapGraceMs: number,
    private readonly gapMaxWaitMs: number,
  ) {}

  get position(): number {
    return this.cursor;
  }

  get hasPendingGap(): boolean {
    return this.gap !== undefined;
  }

  /** Loads the stored cursor, or starts at the current end of the monitor when there is none. */
  async load(pool: Pool): Promise<void> {
    const stored = await pool.query<{ monitor_id: string }>(
      'SELECT monitor_id::text FROM board.aggregator_cursor WHERE entity = $1',
      [this.entity],
    );
    if (stored.rows.length) this.cursor = Number(stored.rows[0].monitor_id);
    else {
      this.cursor = await currentMonitorEnd(pool, this.monitorTable);
      await pool.query(
        `INSERT INTO board.aggregator_cursor (entity, monitor_id) VALUES ($1, $2) ON CONFLICT (entity) DO NOTHING`,
        [this.entity, this.cursor],
      );
    }
    this.highWater = this.cursor;
  }

  async read(pool: Pool): Promise<MonitorRow[]> {
    const rows: MonitorRow[] = [];
    this.oldestWriterBeforeRead = undefined;
    if (this.gap && this.highWater > this.cursor) {
      // Taken before the window is read: a transaction that this snapshot shows as ended is visible to the read.
      const snapshot = await pool.query<{ xmin: string }>(
        'SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS xmin',
      );
      this.oldestWriterBeforeRead = BigInt(snapshot.rows[0].xmin);
      const window = await pool.query<{ id: string; rowId: string | null; op: string }>(
        `SELECT id::text, "rowId", op FROM ${this.monitorTable} WHERE id > $1 AND id <= $2 ORDER BY id`,
        [this.cursor, this.highWater],
      );
      for (const row of window.rows)
        if (!this.processedAboveCursor.has(Number(row.id))) rows.push({ ...row, id: Number(row.id) });
    }
    const fresh = await pool.query<{ id: string; rowId: string | null; op: string }>(
      `SELECT id::text, "rowId", op FROM ${this.monitorTable} WHERE id > $1 ORDER BY id LIMIT $2`,
      [this.highWater, this.batchSize],
    );
    for (const row of fresh.rows) rows.push({ ...row, id: Number(row.id) });
    return rows;
  }

  /** Marks rows as processed and stores the furthest cursor that has no unresolved gap below it. */
  async commit(client: PoolClient, rows: MonitorRow[], dataversion: string | null): Promise<void> {
    for (const row of rows) {
      this.processedAboveCursor.add(row.id);
      if (row.id > this.highWater) this.highWater = row.id;
    }
    const now = Date.now();
    let cursor = this.cursor;
    let gap: MonitorReader['gap'];
    for (const id of [...this.processedAboveCursor].sort((left, right) => left - right)) {
      if (id > cursor + 1) {
        let known = this.gap?.start === cursor + 1 ? this.gap : undefined;
        if (!known) {
          const { rows: snapshotRows } = await client.query<{ xmax: string }>(
            'SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmax',
          );
          known = { start: cursor + 1, firstSeenAt: now, writersBelow: BigInt(snapshotRows[0].xmax) };
        }
        const age = now - known.firstSeenAt;
        // The missing id belongs to a transaction that was open when the gap was first seen, or to one that rolled
        // back. Once every transaction from that moment had ended before the window was last read (and a short
        // grace passed), the gap is permanent.
        const writersEnded =
          this.oldestWriterBeforeRead !== undefined &&
          this.oldestWriterBeforeRead >= known.writersBelow &&
          age >= this.gapGraceMs;
        if (!writersEnded && age < this.gapMaxWaitMs) {
          gap = known;
          break;
        }
      }
      cursor = id;
    }
    this.gap = gap;
    for (const id of this.processedAboveCursor) if (id <= cursor) this.processedAboveCursor.delete(id);
    await client.query(
      `INSERT INTO board.aggregator_cursor (entity, monitor_id, dataversion, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (entity) DO UPDATE
         SET monitor_id = EXCLUDED.monitor_id, dataversion = EXCLUDED.dataversion, updated_at = now()`,
      [this.entity, cursor, dataversion],
    );
    this.cursor = cursor;
  }
}

export async function currentMonitorEnd(pool: Pool, monitorTable: string): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(`SELECT coalesce(max(id), 0)::text AS id FROM ${monitorTable}`);
  return Number(rows[0].id);
}
