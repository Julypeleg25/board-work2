import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { QueryRows } from '../src/database/sql.types';
import { createTestKnex, ID, loadHerdFixture, REPOSITORY_ROOT } from './fixtures/herd-fixture';

interface FixtureConnection {
  query<TRow>(sql: string): Promise<QueryRows<TRow>>;
}

interface CountRow {
  count: number;
}

interface RemarkRow {
  remark: string | null;
}

interface IndexCommentRow {
  index_comment: string | null;
}

interface MissingAndLeftoverRowCounts {
  missing: string;
  extra: string;
}

interface ChangedFieldsLogRow {
  eagle_id: string;
  operation: string;
  changed_fields: string[];
}

interface CompletionLogRow {
  kind: number;
  keys: string[];
  impact: number;
}

interface DeletedLogRowCount {
  deleted: string;
}

const EXPECTED_TRIGGERS_SQL = readFileSync(
  join(REPOSITORY_ROOT, 'db/checks/board-expected-triggers.sql'),
  'utf8',
);
const ENTITY_DATA_COMPLETION_KEY = 'entities:*';

let db: Knex;

const queryRaw = async <TRow>(sql: string): Promise<TRow[]> => {
  const connection: FixtureConnection = await db.client.acquireConnection();

  try {
    return (await connection.query<TRow>(sql)).rows;
  } finally {
    await db.client.releaseConnection(connection);
  }
};

const countOf = async (table: string, where = 'true'): Promise<number> => {
  const { rows } = await db.raw<QueryRows<CountRow>>(
    `SELECT count(*)::int AS count FROM ${table} WHERE ${where}`,
  );

  return rows[0].count;
};

const remarkOf = async (eagleId: string): Promise<string | null> => {
  const { rows } = await db.raw<QueryRows<RemarkRow>>(
    'SELECT remark FROM board.eagle_row WHERE eagle_id = ?',
    [eagleId],
  );

  return rows[0].remark;
};

beforeAll(async () => {
  db = createTestKnex();
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await db.raw('TRUNCATE board.change_log, board.eagle_sync_queue');
});

describe('board install', () => {
  it('has every expected source trigger and the source index created before them', async () => {
    expect(await queryRaw(EXPECTED_TRIGGERS_SQL)).toEqual([]);

    const { rows } = await db.raw<QueryRows<IndexCommentRow>>(
      `SELECT obj_description(to_regclass('herd.eagle_elephant_ids_gin'), 'pg_class') AS index_comment`,
    );

    expect(rows[0].index_comment).toBe('board install: 14-board-source-indexes.sql');
  });

  it('reports a dropped trigger that board.trigger_status cannot see', async () => {
    await db.raw('DROP TRIGGER board_after_update ON herd.otter');

    try {
      expect(await countOf('board.trigger_status', 'NOT ok')).toBe(0);
      expect(await queryRaw(EXPECTED_TRIGGERS_SQL)).toEqual([
        {
          source_schema: 'herd',
          source_table: 'otter',
          trigger_name: 'board_after_update',
          problem: 'trigger missing',
        },
      ]);
    } finally {
      await db.raw(`SELECT board.install_source_triggers('herd', 'otter', 'board.on_otter_change')`);
    }

    expect(await queryRaw(EXPECTED_TRIGGERS_SQL)).toEqual([]);
  });

  it('has a flat row for every source eagle after the fixture build', async () => {
    const { rows } = await db.raw<QueryRows<MissingAndLeftoverRowCounts>>(
      'SELECT missing, extra FROM board.missing_and_leftover_rows()',
    );

    expect(rows[0]).toEqual({ missing: '0', extra: '0' });
  });
});

describe('source write to flat row and change log', () => {
  it('syncs the flat row and logs one row naming the changed column', async () => {
    await db.raw(`UPDATE herd.eagle SET remark = 'first change' WHERE id = ?`, [ID.e1]);

    expect(await remarkOf(ID.e1)).toBe('first change');

    const { rows } = await db.raw<QueryRows<ChangedFieldsLogRow>>(
      'SELECT eagle_id, operation, changed_fields FROM board.change_log ORDER BY sequence',
    );

    expect(rows).toEqual([{ eagle_id: ID.e1, operation: 'U', changed_fields: ['remark'] }]);
  });

  it('queues the eagles instead when the statement is over the inline limit, and the queue worker syncs them', async () => {
    await db.transaction(async (transaction) => {
      await transaction.raw(`SET LOCAL board.inline_limit = 0`);
      await transaction.raw(`UPDATE herd.eagle SET remark = 'queued change' WHERE id IN (?, ?)`, [
        ID.e1,
        ID.e2,
      ]);
    });

    expect(await remarkOf(ID.e1)).not.toBe('queued change');
    expect(await countOf('board.eagle_sync_queue', 'failed_attempts = 0')).toBe(2);

    await db.raw('SELECT board.sync_queued_eagles(500)');

    expect(await countOf('board.eagle_sync_queue')).toBe(0);
    expect(await remarkOf(ID.e1)).toBe('queued change');
    expect(await remarkOf(ID.e2)).toBe('queued change');
  });
});

describe('board.rebuild', () => {
  it('rejects a chunk size outside 1 to 5000', async () => {
    await expect(db.raw('CALL board.rebuild(0)')).rejects.toThrow(/between 1 and 5000/);
    await expect(db.raw('CALL board.rebuild(5001)')).rejects.toThrow(/between 1 and 5000/);
  });

  it('refuses to run inside a transaction', async () => {
    await expect(
      db.transaction(async (transaction) => {
        await transaction.raw('CALL board.rebuild()');
      }),
    ).rejects.toThrow(/invalid transaction termination/);
  });

  it('writes only the completion row when every flat row is already current', async () => {
    await db.raw('CALL board.rebuild(2)');

    const { rows } = await db.raw<QueryRows<CompletionLogRow>>(
      'SELECT kind, keys, impact FROM board.change_log ORDER BY sequence',
    );

    expect(rows).toEqual([{ kind: 2, keys: [ENTITY_DATA_COMPLETION_KEY], impact: 2 }]);
  });

  it('restores a missing flat row, removes a leftover one and repairs a stale one', async () => {
    await db.raw('DELETE FROM board.eagle_row WHERE eagle_id = ?', [ID.e2]);
    await db.raw(`UPDATE board.eagle_row SET remark = 'stale flat value' WHERE eagle_id = ?`, [ID.e3]);
    await db.raw('ALTER TABLE herd.eagle DISABLE TRIGGER board_after_delete');
    await db.raw('DELETE FROM herd.eagle WHERE id = ?', [ID.e5]);
    await db.raw('ALTER TABLE herd.eagle ENABLE ALWAYS TRIGGER board_after_delete');
    expect(await countOf('board.eagle_row', `eagle_id = '${ID.e5}'`)).toBe(1);

    await db.raw('CALL board.rebuild(2)');

    expect(await countOf('board.eagle_row', `eagle_id = '${ID.e5}'`)).toBe(0);
    expect(await countOf('board.eagle_row', `eagle_id = '${ID.e2}'`)).toBe(1);
    expect(await remarkOf(ID.e3)).not.toBe('stale flat value');
    expect(await countOf('board.change_log', `keys <> ARRAY['${ENTITY_DATA_COMPLETION_KEY}']`)).toBe(3);
    expect(await countOf('board.change_log', `keys = ARRAY['${ENTITY_DATA_COMPLETION_KEY}']`)).toBe(1);
  });
});

describe('board.delete_expired_change_log_rows', () => {
  it('deletes the change-log rows that are older than the retention period', async () => {
    await db.raw(`UPDATE herd.eagle SET remark = 'to be cleaned up' WHERE id = ?`, [ID.e1]);
    await db.raw(`UPDATE board.change_log SET changed_at = now() - interval '2 days'`);

    const { rows } = await db.raw<QueryRows<DeletedLogRowCount>>(
      'SELECT board.delete_expired_change_log_rows(100) AS deleted',
    );

    expect(rows[0].deleted).toBe('1');
    expect(await countOf('board.change_log')).toBe(0);
  });
});
