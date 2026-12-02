import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Knex } from 'knex';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

/**
 * Phase 8 review fixes in the board SQL (db/board/10, 11): the elephant trigger's symmetric difference (SQL-P2-3), the pelt change rows' inline limit and fail-open guard (O-P1-5), and the
 * re-runnable trigger install (O-P1-4).
 */
const db = createTestKnex();

beforeAll(async () => {
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

async function maxSeq(): Promise<string> {
  const { rows } = await db.raw<{ rows: { seq: string }[] }>(
    'SELECT coalesce(max(seq), 0)::text AS seq FROM board.change_log',
  );
  return rows[0]!.seq;
}

async function maxRepair(): Promise<string> {
  const { rows } = await db.raw<{ rows: { id: string }[] }>(
    'SELECT coalesce(max(id), 0)::text AS id FROM board.queued_row_refresh',
  );
  return rows[0]!.id;
}

describe('board SQL review fixes', () => {
  it('an elephant update projects only the eagles added to or removed from eagleIds (SQL-P2-3)', async () => {
    const seq = await maxSeq();
    const repair = await maxRepair();
    await db.transaction(async (trx) => {
      // limit 1: re-projecting all listed eagles (e1, e3, e2) would be queued as oversize instead
      await trx.raw(`SET LOCAL board.inline_limit = '1'`);
      await trx.raw(`UPDATE herd.elephant SET "eagleIds" = ? WHERE id = ?`, [[ID.e1, ID.e3, ID.e2], ID.el1]);
    });
    const logged = await db.raw<{ rows: { eagle_id: string; keys: string[] }[] }>(
      'SELECT eagle_id::text, keys FROM board.change_log WHERE seq > ?::bigint ORDER BY seq',
      [seq],
    );
    expect(logged.rows.map((r) => r.eagle_id)).toEqual([ID.e2]);
    expect(logged.rows[0]!.keys).toContain(`elephant:${ID.el1}`);
    const queued = await db.raw<{ rows: unknown[] }>(
      'SELECT 1 FROM board.queued_row_refresh WHERE id > ?::bigint',
      [repair],
    );
    expect(queued.rows).toHaveLength(0);
  });

  it('an elephant call-sign change still relabels the eagles naming it', async () => {
    await db.raw(`UPDATE herd.eagle SET "elephantIds" = ?::jsonb WHERE id = ?`, [
      JSON.stringify([ID.el1]),
      ID.e3,
    ]);
    await db.raw(`UPDATE herd.elephant SET "callSign" = 'Trunk' WHERE id = ?`, [ID.el1]);
    const { rows } = await db.raw<{ rows: { elephant_call_signs: string[] }[] }>(
      'SELECT elephant_call_signs FROM board.eagle_row WHERE kind = 0 AND eagle_id = ?::text',
      [ID.e3],
    );
    expect(rows[0]!.elephant_call_signs).toEqual(['Trunk']);
  });

  it('logs a pelt change as a VIEW row inline (O-P1-5)', async () => {
    const seq = await maxSeq();
    await db.raw(`UPDATE herd.eagle SET pelt = '{"p":2}' WHERE id = ?`, [ID.e1]);
    const { rows } = await db.raw<{ rows: { eagle_id: string; impact: number }[] }>(
      'SELECT eagle_id::text, impact FROM board.change_log WHERE seq > ?::bigint',
      [seq],
    );
    expect(rows).toEqual([{ eagle_id: ID.e1, impact: 2 }]);
  });

  it('logs a component (badger) pelt change as VIEW rows even when updatedAt is unchanged (audit A11)', async () => {
    const { rows: affectedEagles } = await db.raw<{ rows: { id: string }[] }>(
      `SELECT id FROM herd.eagle WHERE "attackableIds" && ?::varchar[] ORDER BY id`,
      [['r1']],
    );
    const before = await viewToken(ID.e1);
    const seq = await maxSeq();
    await db.raw(`UPDATE herd.badger SET pelt = '{"part":"one, revised"}' WHERE id = 'bd1'`);
    const { rows } = await db.raw<{ rows: { eagle_id: string; impact: number }[] }>(
      'SELECT eagle_id::text, impact FROM board.change_log WHERE seq > ?::bigint ORDER BY eagle_id',
      [seq],
    );
    expect(await viewToken(ID.e1)).toBe(before); // the projection is unchanged: only the VIEW signal tells cards
    expect(rows).toEqual(affectedEagles.map(({ id }) => ({ eagle_id: id, impact: 2 })));
  });

  /** Calls of a board function made by `statement`, counted within one transaction (audit A10 gates). */
  async function callsDuring(fn: string, statement: string, bindings: string[] = []): Promise<number> {
    return db.transaction(async (trx) => {
      await trx.raw(`SET LOCAL track_functions = 'pl'`);
      // the "xact" counter can still hold unflushed calls of earlier transactions on this connection (PG15+ flushes
      // pending statistics at most once a second): measure the difference around the statement
      const calls = async () =>
        Number(
          (
            await trx.raw<{ rows: { calls: string }[] }>(
              `SELECT coalesce(pg_stat_get_xact_function_calls(?::regproc), 0)::text AS calls`,
              [fn],
            )
          ).rows[0]!.calls,
        );
      const before = await calls();
      await trx.raw(statement, bindings);
      return (await calls()) - before;
    });
  }

  it('skips owl and boar updates that change no projected column, and still projects a rename (audit A10)', async () => {
    expect(
      await callsDuring(
        'board.eagle_ids_by_column',
        `UPDATE herd.owl SET pelt = '{"r":1}', "updatedAt" = now() WHERE id = ?`,
        [ID.o1],
      ),
    ).toBe(0);
    expect(
      await callsDuring('board.eagle_ids_by_column', `UPDATE herd.owl SET name = 'Owl One (A10)' WHERE id = ?`, [
        ID.o1,
      ]),
    ).toBe(1);
    await db.raw(`UPDATE herd.owl SET name = 'Owl One' WHERE id = ?`, [ID.o1]);
  });

  it('skips eagle policy and score updates that keep eagleId and campaignId, and projects a campaign change (audit A10)', async () => {
    expect(
      await callsDuring(
        'board.refresh_eagle_rows',
        `UPDATE herd."eaglePolicy" SET "eagleId" = "eagleId" WHERE id = 'pol1'`,
      ),
    ).toBe(0);
    expect(
      await callsDuring(
        'board.refresh_eagle_rows',
        `UPDATE herd."eagleScore" SET "eagleId" = "eagleId" WHERE id = 's1'`,
      ),
    ).toBe(0);
    await db.raw(`UPDATE herd."eagleScore" SET "campaignId" = 8 WHERE id = 's1'`);
    const { rows } = await db.raw<{ rows: { campaign_ids: number[] }[] }>(
      'SELECT campaign_ids FROM board.eagle_row WHERE kind = 0 AND eagle_id = ?::text',
      [ID.e2],
    );
    expect(rows[0]!.campaign_ids).toEqual([8]);
    await db.raw(`UPDATE herd."eagleScore" SET "campaignId" = 7 WHERE id = 's1'`);
  });

  it('queues pelt changes beyond board.inline_limit instead of logging them inline (O-P1-5)', async () => {
    const seq = await maxSeq();
    const repair = await maxRepair();
    await db.transaction(async (trx) => {
      await trx.raw(`SET LOCAL board.inline_limit = '1'`);
      await trx.raw(`UPDATE herd.eagle SET pelt = '{"p":3}' WHERE id IN (?, ?)`, [ID.e1, ID.e3]);
    });
    const pelt = await db.raw<{ rows: { reason: string; eagle_ids: string[] }[] }>(
      `SELECT reason, eagle_ids::text[] AS eagle_ids FROM board.queued_row_refresh WHERE id > ?::bigint AND source = 'eagle.pelt'`,
      [repair],
    );
    expect(pelt.rows).toHaveLength(1);
    expect(pelt.rows[0]!.reason).toBe('oversize');
    expect([...pelt.rows[0]!.eagle_ids].sort()).toEqual([ID.e1, ID.e3]);
    const logged = await db.raw<{ rows: unknown[] }>('SELECT 1 FROM board.change_log WHERE seq > ?::bigint', [
      seq,
    ]);
    expect(logged.rows).toHaveLength(0);
  });

  it('re-installing the triggers keeps them ENABLE ALWAYS and working (O-P1-4)', async () => {
    await db.raw(`SELECT board.install_source_triggers('herd', 'eagle', 'board.on_eagle_change', '0')`);
    const status = await db.raw<{ rows: { trigger: string; enabled: string }[] }>(
      `SELECT trigger, enabled FROM board.trigger_status WHERE "table" = 'eagle' ORDER BY 1`,
    );
    expect(status.rows).toEqual([
      { trigger: 'board_after_delete', enabled: 'A' },
      { trigger: 'board_after_insert', enabled: 'A' },
      { trigger: 'board_after_truncate', enabled: 'A' },
      { trigger: 'board_after_update', enabled: 'A' },
    ]);
    const seq = await maxSeq();
    await db.raw(`UPDATE herd.eagle SET remark = 'reinstalled' WHERE id = ?`, [ID.e3]);
    const { rows } = await db.raw<{ rows: unknown[] }>(
      'SELECT 1 FROM board.change_log WHERE seq > ?::bigint',
      [seq],
    );
    expect(rows.length).toBeGreaterThan(0);
  });
});
