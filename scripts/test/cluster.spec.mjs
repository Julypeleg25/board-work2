import assert from 'node:assert/strict';
import { it } from 'node:test';
import { primary, query, standby } from '../test-cluster.mjs';

it('uses a writable primary and a distinct read-only standby that replays a synthetic write', async () => {
  assert.equal(query(primary, 'SELECT pg_is_in_recovery()'), 'f');
  assert.equal(query(standby, 'SELECT pg_is_in_recovery()'), 't');
  assert.equal(query(standby, 'SHOW transaction_read_only'), 'on');
  query(
    primary,
    'CREATE TABLE public.herd_replica_probe(id int PRIMARY KEY); INSERT INTO public.herd_replica_probe VALUES (1)',
  );
  try {
    const lsn = query(primary, 'SELECT pg_current_wal_lsn()');
    for (
      let attempt = 0;
      query(standby, `SELECT pg_last_wal_replay_lsn() >= '${lsn}'::pg_lsn`) !== 't';
      attempt++
    ) {
      assert.ok(attempt < 100, 'Standby did not replay the primary write');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(query(standby, 'SELECT count(*) FROM public.herd_replica_probe'), '1');
  } finally {
    query(primary, 'DROP TABLE public.herd_replica_probe');
  }
});
