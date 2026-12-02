import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex(4);
const views = new EagleViewsRepository(db);
beforeEach(() => loadHerdFixture(db));
afterAll(() => db.destroy());

const card = async (id: string) => (await views.fetch('CARD', [id]))[0];
const clearJournal = () => db.raw('TRUNCATE board.change_log');
const changedIds = async () =>
  (
    await db.raw<{ rows: { id: string }[] }>(
      'SELECT DISTINCT eagle_id::text AS id FROM board.change_log WHERE kind=0 ORDER BY id',
    )
  ).rows.map((row) => row.id);

/** Independent source query: join membership keys, then deduplicate source entities before aggregation. */
const referenceComponents = async (id: string) =>
  (
    await db.raw<{ rows: { components: unknown[] }[] }>(
      `
  SELECT coalesce(jsonb_agg(component.pelt ORDER BY component.id),'[]') AS components FROM (
    SELECT DISTINCT component.id, component.pelt FROM herd.eagle eagle
    CROSS JOIN LATERAL unnest(eagle."attackableIds") membership(component_key)
    JOIN herd.badger component ON component.ref=membership.component_key
    WHERE eagle.id=?
  ) component`,
      [id],
    )
  ).rows[0].components;

describe('eagle-owned component reference membership', () => {
  it('uses business keys across targets and never includes unrelated eagles sharing a target', async () => {
    await db.raw(`UPDATE herd.eagle SET "attackableIds"=CASE id WHEN '101' THEN ARRAY['r1']
      WHEN '102' THEN ARRAY['r1'] ELSE ARRAY[]::varchar[] END WHERE id IN ('101','102','105')`);
    expect((await card('101')).data.badgers).toEqual([{ part: 'one' }]);
    expect((await card('102')).data.badgers).toEqual([{ part: 'one' }]);
    expect((await card('105')).data.badgers).toEqual([]);
    const before = await views.readEntityVersions('CARD', ['101', '102', '105']);
    await clearJournal();
    await db.raw(`UPDATE herd.badger SET pelt='{"part":"changed"}' WHERE id='bd1'`);
    expect(await changedIds()).toEqual(['101', '102']);
    const after = await views.readEntityVersions('CARD', ['101', '102', '105']);
    expect(after.get('101')).not.toBe(before.get('101'));
    expect(after.get('102')).not.toBe(before.get('102'));
    expect(after.get('105')).toBe(before.get('105'));
    expect((await card('102')).data.badgers).toEqual(await referenceComponents('102'));
  });

  it.each([null, [], ['missing'], ['201', 'bd1', 'component-one']].map((keys) => [keys]))(
    'handles absent and wrong-namespace memberships %j',
    async (keys) => {
      await db.raw('UPDATE herd.eagle SET "attackableIds"=?::varchar[] WHERE id=\'101\'', [keys]);
      expect((await card('101')).data.badgers).toEqual([]);
      await clearJournal();
      await db.raw(`UPDATE herd.badger SET pelt='{"part":"irrelevant"}' WHERE id='bd1'`);
      expect(await changedIds()).not.toContain('101');
    },
  );

  it('treats duplicate/reordered memberships as a set, with deterministic payload and stable tokens', async () => {
    const before = await card('101');
    await clearJournal();
    await db.transaction(async (transaction) => {
      await transaction.raw("SET LOCAL board.inline_limit='0'");
      await transaction.raw(`UPDATE herd.eagle SET "attackableIds"=ARRAY['r2','r1','r1',NULL] WHERE id='101'`);
    });
    expect((await db.raw('SELECT count(*)::int AS count FROM board.queued_row_refresh')).rows[0].count).toBe(0);
    const after = await card('101');
    expect(after.data.badgers).toEqual([{ part: 'one' }, { part: 'two' }]);
    expect(after.data.badgers).toEqual(await referenceComponents('101'));
    expect(after.token).toBe(before.token);
    expect(await changedIds()).toEqual([]);
  });

  it('removes obsolete eagle memberships even when the target is missing', async () => {
    await db.raw(`UPDATE herd.eagle SET "attackableIds"=ARRAY['r2'],"mooseId"=NULL WHERE id='101'`);
    expect((await card('101')).data.badgers).toEqual([{ part: 'two' }]);
    await clearJournal();
    await db.raw(`UPDATE herd.badger SET pelt='{"part":"old-reference"}' WHERE id='bd1'`);
    expect(await changedIds()).toEqual(['105']);
    await clearJournal();
    await db.raw(`UPDATE herd.badger SET pelt='{"part":"new-reference"}' WHERE id='bd2'`);
    expect(await changedIds()).toEqual(['101', '105']);
  });

  it('resolves both old and new component keys when a component moves', async () => {
    await db.raw(`UPDATE herd.eagle SET "attackableIds"=ARRAY['component-next'] WHERE id='102'`);
    await clearJournal();
    await db.raw(`UPDATE herd.badger SET ref='component-next' WHERE id='bd1'`);
    expect(await changedIds()).toEqual(['101', '102', '105']);
    expect((await card('101')).data.badgers).toEqual([{ part: 'two' }]);
    expect((await card('102')).data.badgers).toEqual([{ part: 'one' }]);
  });

  it('detects component insertion/deletion and ignores legacy site/timestamp metadata', async () => {
    await clearJournal();
    await db.raw(
      `UPDATE herd.badger SET "mooseId"='202',"updatedAt"=now()+interval '1 day' WHERE id='bd1'`,
    );
    expect(await changedIds()).toEqual([]);
    await db.raw(`DELETE FROM herd.badger WHERE id='bd1'`);
    expect(await changedIds()).toEqual(['101', '105']);
    await clearJournal();
    await db.raw(
      `INSERT INTO herd.badger(id,ref,pelt) VALUES('new-component','r1','{"part":"replacement"}')`,
    );
    expect(await changedIds()).toEqual(['101', '105']);
    expect((await card('101')).data.badgers).toEqual(await referenceComponents('101'));
  });

  it('uses the same membership relation for bank entities without leaking bank-only updates into board results', async () => {
    await db.raw(`INSERT INTO herd."bankEagle" SELECT * FROM herd.eagle WHERE id='101'`);
    await db.raw(`UPDATE herd."bankEagle" SET "attackableIds"=ARRAY['bank-component'] WHERE id='101'`);
    await db.raw(`INSERT INTO herd.badger(id,ref,pelt) VALUES('bank','bank-component','{}')`);
    await clearJournal();
    await db.raw(`UPDATE herd.badger SET pelt='{"bank":true}' WHERE id='bank'`);
    const rows = (await db.raw('SELECT kind,eagle_id::text,impact FROM board.change_log')).rows;
    expect(rows).toEqual([{ kind: 1, eagle_id: '101', impact: 2 }]);
  });

  it('retains and repairs oversized component document obligations after commit', async () => {
    await clearJournal();
    await db.transaction(async (transaction) => {
      await transaction.raw(`SET LOCAL board.inline_limit='0'`);
      await transaction.raw(`UPDATE herd.badger SET pelt='{"part":"queued"}' WHERE id='bd1'`);
    });
    expect(
      (await db.raw('SELECT log_card_change,eagle_ids::text[] FROM board.queued_row_refresh WHERE done_at IS NULL')).rows,
    ).toEqual([{ log_card_change: true, eagle_ids: ['101', '105'] }]);
    const worker = new BoardDataUpdater(db, {
      enabled: true,
      intervalMs: 1000,
      batch: 20,
      statementTimeoutMs: 10000,
    });
    await worker.runOnce();
    expect(await changedIds()).toEqual(['101', '105']);
    expect((await card('101')).data.badgers).toEqual(await referenceComponents('101'));
    expect(
      (await db.raw('SELECT count(*)::int AS count FROM board.queued_row_refresh WHERE done_at IS NULL')).rows[0]
        .count,
    ).toBe(0);
  });
});
