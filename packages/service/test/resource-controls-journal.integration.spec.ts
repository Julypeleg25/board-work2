import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { JournalRowCapacityError } from '../src/change-journal/journal-row-capacity-error';

const db = createTestKnex();
beforeAll(async () => loadHerdFixture(db));
afterAll(async () => db.destroy());

it('alarms on an oversized row, preserves the cursor and replays every effect after correction', async () => {
  const errors = vi.fn();
  const feed = new ChangeJournalReader(db, { pollMs: 100, pageSize: 1, maxPollBytes: 1024 }, Date.now, errors);
  const transitions: string[] = [];
  feed.onTransition(({ reason }) => transitions.push(reason));
  await feed.poll();
  const cursor = feed.snapshot().lastAcknowledgedJournalSequence;
  const inserted = await db.raw<{ rows: { seq: string }[] }>(
    `INSERT INTO board.change_log(kind,eagle_id,op,keys,impact)
     VALUES(0,'101','U',ARRAY[repeat('x',2048)],3),
           (0,'102','U',ARRAY['after-oversized'],3) RETURNING seq::text`,
  );
  const delivered: string[] = [];
  feed.onBatch((batch) => delivered.push(...batch.rows.map(({ seq }) => String(seq))));
  await feed.poll();
  expect(feed.oversizedRow).toBeInstanceOf(JournalRowCapacityError);
  expect(feed.oversizedRow?.sequence).toBe(inserted.rows[0].seq);
  expect(feed.oversizedRow?.payloadBytes).toBeGreaterThan(1024);
  expect(feed.snapshot().lastAcknowledgedJournalSequence).toBe(cursor);
  expect(feed.isJournalTrackingAvailable()).toBe(false);
  expect(transitions).toContain('OVERSIZED_JOURNAL_ROW');
  expect(delivered).toEqual([]);
  await feed.poll();
  expect(feed.snapshot().lastAcknowledgedJournalSequence).toBe(cursor);
  expect(errors).toHaveBeenCalledTimes(2);
  // Explicit operator correction in the disposable test database, never skip the poisoned row.
  await db.raw('UPDATE board.change_log SET keys=ARRAY[?] WHERE seq=?', ['corrected', inserted.rows[0].seq]);
  await feed.poll();
  expect(delivered).toEqual(inserted.rows.map(({ seq }) => seq));
  expect(feed.oversizedRow).toBeUndefined();
  expect(feed.isJournalTrackingAvailable()).toBe(true);
});

it('accepts a row exactly at its SQL JSON byte limit and alarms one byte below that size', async () => {
  let maxPollBytes = 1_000_000;
  const options = {
    pollMs: 100,
    pageSize: 1,
    get maxPollBytes() {
      return maxPollBytes;
    },
  };
  const feed = new ChangeJournalReader(db, options);
  await feed.poll();
  const inserted = await db.raw<{ rows: { seq: string }[] }>(
    `INSERT INTO board.change_log(kind,eagle_id,op,keys,impact)
     VALUES(0,'101','U',ARRAY['exact-boundary'],3) RETURNING seq::text`,
  );
  const sized = await db.raw<{ rows: { bytes: number }[] }>(
    'SELECT octet_length(row_to_json(log)::text) AS bytes FROM board.change_log log WHERE seq=?',
    [inserted.rows[0].seq],
  );
  maxPollBytes = sized.rows[0].bytes - 1;
  await feed.poll();
  expect(feed.oversizedRow?.payloadBytes).toBe(maxPollBytes + 1);
  maxPollBytes += 1;
  expect((await feed.poll())?.rows.map(({ seq }) => String(seq))).toEqual([inserted.rows[0].seq]);
  expect(feed.lastPollBytes).toBe(maxPollBytes);
  expect(feed.isJournalTrackingAvailable()).toBe(true);
});
