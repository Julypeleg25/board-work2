import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EagleView } from '@herd/contract';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';
import { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import { changedEagleViews } from '../src/eagle-views/changed-item-ids';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('source delta gates and additive migration', () => {
  it('falls back globally before deduplicating an excessive aggregate scope payload', async () => {
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await feed.poll();
    try {
      await db.raw(`INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason,source)
        VALUES(0,ARRAY[101]::text[],'manual','scope-budget-test'),
              (0,ARRAY[102]::text[],'manual','scope-budget-test')`);
      // Simulate a future producer's larger payload. Even duplicate keys count against the work budget.
      await db.raw(`UPDATE board.queued_row_refresh SET scope_keys=array_fill('eagle:101'::text,ARRAY[1025])
                   WHERE source='scope-budget-test'`);
      await feed.poll();
      expect(feed.healthReport()).toMatchObject({ available: true, state: 'PROJECTION_PENDING_UNKNOWN' });
    } finally {
      await db.raw(`DELETE FROM board.queued_row_refresh WHERE source='scope-budget-test'`);
    }
  });

  it('compares every flat column in both directions, including NULL, arrays and point geometry', async () => {
    const columns = await db.raw<{ rows: { column_name: string; udt_name: string }[] }>(
      `SELECT column_name,udt_name FROM information_schema.columns
       WHERE table_schema='board' AND table_name='eagle_row' ORDER BY ordinal_position`,
    );
    expect(columns.rows).toHaveLength(56);
    for (const { column_name: field, udt_name: type } of columns.rows) {
      const replacement = type.startsWith('_')
        ? type === '_text'
          ? ['new-label']
          : [999999]
        : type === 'bool'
          ? null
          : type === 'uuid'
            ? '00000000-0000-4000-8000-000000000099'
            : type === 'timestamptz'
              ? '2031-01-01T00:00:00Z'
              : type === 'geometry'
                ? 'SRID=4326;POINT(1 2)'
                : ['int8', 'int4', 'int2'].includes(type)
                  ? 999
                  : `changed-${field}`;
      // For booleans compare true/false directly; for other types also check NULL in both directions.
      const first = type === 'bool' ? true : replacement;
      const second = type === 'bool' ? false : null;
      const { rows } = await db.raw<{ rows: { forward: string[]; backward: string[]; same: string[] }[] }>(
        `WITH pairs AS (SELECT jsonb_populate_record(r,?::jsonb) AS a,jsonb_populate_record(r,?::jsonb) AS b
           FROM board.eagle_row r WHERE kind=0 AND eagle_id=101)
         SELECT board.changed_fields(a,b) AS forward,board.changed_fields(b,a) AS backward,
                board.changed_fields(a,a) AS same FROM pairs`,
        [JSON.stringify({ [field]: first }), JSON.stringify({ [field]: second })],
      );
      expect(rows[0], field).toEqual({ forward: [field], backward: [field], same: [] });
      if (type === 'bool') {
        const result = await db.raw(
          `WITH pairs AS (SELECT jsonb_populate_record(r,?::jsonb) AS a,
          jsonb_populate_record(r,?::jsonb) AS b FROM board.eagle_row r WHERE kind=0 AND eagle_id=101)
          SELECT board.changed_fields(a,b) AS fields FROM pairs`,
          [JSON.stringify({ [field]: true }), JSON.stringify({ [field]: null })],
        );
        expect(result.rows[0].fields).toEqual([field]);
      }
    }
  });

  it('signals source-only option changes when an unnamed otter appears or disappears', async () => {
    await db.raw(`UPDATE herd.eagle SET "otterId"='999919' WHERE id='101'`);
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await feed.poll();
    await db.raw(`INSERT INTO herd.otter(id,name) VALUES('999919',NULL)`);
    expect((await feed.poll())?.rows).toContainEqual(
      expect.objectContaining({
        kind: 'filter-options',
        impact: ['filter-options'],
        keys: expect.arrayContaining(['eagle:101', 'fox:301', 'wolf:701']),
        sourceTable: 'otter',
      }),
    );
    await db.raw(`DELETE FROM herd.otter WHERE id='999919'`);
    expect((await feed.poll())?.rows).toContainEqual(
      expect.objectContaining({ kind: 'filter-options', sourceTable: 'otter' }),
    );
    await db.raw(`UPDATE herd.eagle SET "otterId"='601' WHERE id='101'`);
  });
  it('does not resolve fanout or enqueue work for unrelated source columns', async () => {
    await db.transaction(async (trx) => {
      // Tripwire runs only when the resolver would issue a real SQL lookup; empty calls stay harmless.
      await trx.raw(`CREATE OR REPLACE FUNCTION board.eagle_ids_by_column(p_column text, p_values text[], OUT eagle_ids text[], OUT bank_eagle_ids text[])
        LANGUAGE plpgsql AS $test$ BEGIN IF coalesce(cardinality(p_values),0)>0 THEN
          RAISE EXCEPTION 'irrelevant update entered fanout resolver'; END IF; END $test$`);
      await trx.raw(`CREATE OR REPLACE FUNCTION board.eagle_ids_by_json_member(p_column text, p_values text[], OUT eagle_ids text[], OUT bank_eagle_ids text[])
        LANGUAGE plpgsql AS $test$ BEGIN IF coalesce(cardinality(p_values),0)>0 THEN
          RAISE EXCEPTION 'irrelevant update entered JSON fanout resolver'; END IF; END $test$`);
      const before = (await trx.raw('SELECT count(*)::int AS n FROM board.queued_row_refresh')).rows[0].n;
      const seq = (await trx.raw('SELECT coalesce(max(seq),0)::text AS seq FROM board.change_log')).rows[0]
        .seq;
      for (const sql of [
        `UPDATE herd.eagle SET delay='unused' WHERE id='101'`,
        `UPDATE herd.eagle SET "updatedAt"="updatedAt"+interval '1 day' WHERE id='101'`,
        `UPDATE herd.moose SET "updatedAt"="updatedAt"+interval '1 day' WHERE id='201'`,
        `UPDATE herd.otter SET "updatedAt"="updatedAt"+interval '1 day' WHERE id='601'`,
        `UPDATE herd.fox SET "updatedAt"="updatedAt"+interval '1 day' WHERE id='301'`,
        `UPDATE herd.badger SET "updatedAt"="updatedAt"+interval '1 day' WHERE id='bd1'`,
        `UPDATE herd.moose SET "synPad01"='{"unused":true}' WHERE id='201'`,
        `UPDATE herd.otter SET pelt='{"unused":true}' WHERE id='601'`,
        `UPDATE herd.fox SET pelt='{"unused":true}' WHERE id='301'`,
        `UPDATE herd.owl SET pelt='{"unused":true}' WHERE id='401'`,
        `UPDATE herd.boar SET "updatedAt"=now() WHERE id='501'`,
        `UPDATE herd.hawk SET "updatedAt"=now() WHERE id='801'`,
        `UPDATE herd.wolf SET "updatedAt"=now() WHERE id='701'`,
        `UPDATE herd.elephant SET pelt='{"unused":true}' WHERE id='1001'`,
        `UPDATE herd.badger SET "mooseId"='unused' WHERE id='bd1'`,
        `UPDATE herd.preset SET name='unused' WHERE id='p1'`,
      ])
        await trx.raw(sql);
      expect((await trx.raw('SELECT count(*)::int AS n FROM board.queued_row_refresh')).rows[0].n).toBe(before);
      expect(
        (await trx.raw('SELECT count(*)::int AS n FROM board.change_log WHERE seq > ?::bigint', [seq]))
          .rows[0].n,
      ).toBe(0);
      // Roll back the test's function replacements and mutations as one isolated unit.
      await trx.rollback();
    });
  });

  it('reapplies the additive schema without fabricating dependencies for historical rows', async () => {
    await db.raw(`INSERT INTO board.change_log(kind,eagle_id,op,keys) VALUES(0,101,'U',ARRAY['eagle:101'])`);
    const client = await db.client.acquireConnection();
    try {
      for (const file of [
        '10-board-tables.sql',
        '11-board-row-refresh.sql',
        '12-board-source-triggers.sql',
        '13-board-maintenance.sql',
      ]) {
        await client.query(readFileSync(resolve(__dirname, '../../../../db/board', file), 'utf8'));
      }
    } finally {
      await db.client.releaseConnection(client);
    }
    const row = (
      await db.raw(`SELECT changed_fields, dependency_schema_version, membership_changed
      FROM board.change_log WHERE eagle_id=101 ORDER BY seq DESC LIMIT 1`)
    ).rows[0];
    expect(row).toEqual({ changed_fields: null, dependency_schema_version: 0, membership_changed: null });
  });

  it('preserves unknown coverage for full rebuilds and scopes a small job across old/new selection tags', async () => {
    await db.transaction(async (trx) => {
      await trx.raw(`SET LOCAL board.inline_limit='0'`);
      await trx.raw(`UPDATE herd.eagle SET "foxId"='den2' WHERE id='101'`);
      const row = (
        await trx.raw('SELECT scope_complete, scope_keys FROM board.queued_row_refresh ORDER BY id DESC LIMIT 1')
      ).rows[0];
      expect(row.scope_complete).toBe(true);
      expect(row.scope_keys).toEqual(
        expect.arrayContaining(['fox:301', 'fox:302', 'wolf:701', 'hawk:801', 'elephant:1001']),
      );
      await trx.raw(`INSERT INTO board.queued_row_refresh(kind,eagle_ids,reason) VALUES(NULL,NULL,'manual')`);
      expect(
        (await trx.raw('SELECT scope_complete FROM board.queued_row_refresh ORDER BY id DESC LIMIT 1')).rows[0]
          .scope_complete,
      ).toBe(false);
      await trx.rollback();
    });
  });

  it('preserves the durable repair with unknown coverage if the optional scope lookup fails', async () => {
    await db.transaction(async (trx) => {
      await trx.raw(`CREATE OR REPLACE FUNCTION board.selection_keys(fox bigint, owl bigint, boar bigint, otter bigint,
        wolves bigint[], hawks bigint[], elephants bigint[], eagle bigint) RETURNS text[] LANGUAGE plpgsql AS $test$
        BEGIN RAISE EXCEPTION 'scope lookup unavailable'; END $test$`);
      await trx.raw(`SET LOCAL board.inline_limit='0'`);
      await trx.raw(`UPDATE herd.eagle SET fang='queued-with-unknown-scope' WHERE id='101'`);
      expect(
        (
          await trx.raw(
            'SELECT eagle_ids::text[],scope_complete,scope_keys FROM board.queued_row_refresh ORDER BY id DESC LIMIT 1',
          )
        ).rows[0],
      ).toEqual({ eagle_ids: ['101'], scope_complete: false, scope_keys: null });
      await trx.rollback();
    });
  });
});

const views: readonly EagleView[] = ['ROW', 'CARD', 'MAP'];
const mutations = [
  `UPDATE herd.eagle SET "latestEventAt"='2040-01-01T00:00:00Z' WHERE id='101'`,
  `UPDATE herd.eagle SET pelt='{"timestamp":"eagle"}', "updatedAt"="updatedAt"+interval '1 day' WHERE id='101'`,
  `UPDATE herd.moose SET pelt='{"timestamp":"moose"}', "updatedAt"="updatedAt"+interval '1 day' WHERE id='201'`,
  `UPDATE herd.badger SET pelt='{"timestamp":"badger"}', "updatedAt"="updatedAt"+interval '1 day' WHERE id='bd1'`,
  `UPDATE herd.eagle SET pelt='{"new":"eagle"}' WHERE id='101'`,
  `UPDATE herd.moose SET pelt='{"new":"moose"}' WHERE id='201'`,
  `UPDATE herd.badger SET pelt='{"new":"badger"}' WHERE id='bd1'`,
  `UPDATE herd.badger SET ref='component-next' WHERE id='bd1'`,
  `UPDATE herd.moose SET "isRestricted"=true WHERE id='201'`,
  `UPDATE herd."mooseEssence" SET name='new-essence' WHERE id='ess1'`,
  `UPDATE herd.owl SET name='new-owl', number='new-number' WHERE id='401'`,
  `UPDATE herd.boar SET number='new-number' WHERE id='501'`,
  `UPDATE herd.eagle SET "linkStatus"='new-link', "chosenWolvesStatus"='new-chosen' WHERE id='101'`,
  `UPDATE herd.eagle SET "latestEventAt"=now(), "trailStep"='new-step' WHERE id='101'`,
];

describe('durable view field signals with frozen updatedAt', () => {
  it.each(mutations)('%s', async (sql) => {
    const repository = new EagleViewsRepository(db);
    const before = new Map<EagleView, Map<string, string>>();
    for (const view of views)
      before.set(view, await repository.readEntityVersions(view, [ID.e1, ID.e2, ID.e5]));
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await feed.poll();
    const trx = await db.transaction();
    // Commit so the real feed, not a test decoder, observes each durable obligation.
    await trx.raw(sql);
    await trx.commit();
    const batch = await feed.poll();
    expect(batch).toBeDefined();
    const routed = changedEagleViews(batch!);
    for (const view of views) {
      const after = await repository.readEntityVersions(view, [ID.e1, ID.e2, ID.e5]);
      for (const [id, token] of after) {
        if (token !== before.get(view)?.get(id))
          expect(routed.get(view), `${sql} missed ${view}:${id}`).toContain(id);
      }
    }
  });
});
