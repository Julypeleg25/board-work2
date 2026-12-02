import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { applyFeedPage } from '../../../../replicator/src/feed';
import { enqueueFeedEvents } from '../../../../replicator/src/tx';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
const pool = new Pool({
  connectionString: process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
});
beforeAll(async () => {
  await loadHerdFixture(db);
  await db.raw('TRUNCATE upstream.feed, upstream.cursor');
});
afterAll(async () => {
  await pool.end();
  await db.destroy();
});

describe('synthetic feed ordering', () => {
  it('applies the final operation per ID for delete/reinsert and insert/delete pages', async () => {
    const { rows } = await pool.query<{ pelt: Record<string, unknown> }>(
      'SELECT to_jsonb(w) AS pelt FROM herd.wolf w WHERE id=$1',
      [ID.w1],
    );
    const pelt = { ...rows[0].pelt, name: 'Reinserted' };
    await applyFeedPage(pool, 'b', [
      { sequence: '10', entity: 'wolf', id: ID.w1, op: 'D', pelt: { id: ID.w1 } },
      { sequence: '11', entity: 'wolf', id: ID.w1, op: 'U', pelt },
    ]);
    expect((await pool.query('SELECT name FROM herd.wolf WHERE id=$1', [ID.w1])).rows[0].name).toBe(
      'Reinserted',
    );
    await applyFeedPage(pool, 'b', [
      { sequence: '12', entity: 'wolf', id: ID.w1, op: 'U', pelt },
      { sequence: '13', entity: 'wolf', id: ID.w1, op: 'D', pelt: { id: ID.w1 } },
    ]);
    expect((await pool.query('SELECT id FROM herd.wolf WHERE id=$1', [ID.w1])).rows).toHaveLength(0);
    expect(
      (await pool.query("SELECT sequence::text FROM upstream.cursor WHERE feed='b'")).rows[0].sequence,
    ).toBe('13');
  });

  it('prevents another producer from allocating a later sequence before the earlier producer commits', async () => {
    const first = await pool.connect();
    const second = await pool.connect();
    try {
      await first.query('BEGIN');
      await first.query('SELECT pg_advisory_xact_lock(73417, 1)');
      const inserted = await first.query(`INSERT INTO upstream.feed(sequence,feed,entity,id,op,pelt)
        VALUES(nextval('herd.dataversion_b'),'b','wolf','991','D','{"id":"991"}') RETURNING sequence::text`);
      let completed = false;
      const later = enqueueFeedEvents(second, 'wolf', 'b', [
        { id: '992', op: 'D', pelt: { id: '992' } },
      ]).then(() => {
        completed = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(completed).toBe(false);
      expect((await pool.query('SELECT id FROM upstream.feed')).rows).toHaveLength(0);
      await first.query('COMMIT');
      await later;
      const feed = await pool.query(
        'SELECT id,sequence::text FROM upstream.feed ORDER BY upstream.feed.sequence',
      );
      expect(feed.rows.map((row) => row.id)).toEqual(['991', '992']);
      expect(feed.rows[0].sequence).toBe(inserted.rows[0].sequence);
      expect(BigInt(feed.rows[1].sequence)).toBeGreaterThan(BigInt(feed.rows[0].sequence));
    } finally {
      await first.query('ROLLBACK');
      first.release();
      second.release();
    }
  });
});
