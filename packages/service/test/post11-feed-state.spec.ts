import { expect, it } from 'vitest';
import { ChangeJournalReader, ChangeJournalDatabase } from '../src/change-journal/change-journal-reader';

it('classifies a retention rebaseline immediately without relying on error wording', () => {
  const db: ChangeJournalDatabase = {
    transaction: async () => {
      throw new Error('unused');
    },
  };
  const feed = new ChangeJournalReader(db, { pollMs: 100, pageSize: 10 });
  const beforeGeneration = feed.snapshot().baselineGeneration;
  feed.resetAfterRetentionGap();
  expect(feed.snapshot().state).toBe('FEED_GAP');
  expect(feed.healthReport().state).toBe('FEED_GAP');
  expect(feed.snapshot().baselineGeneration).toBe(beforeGeneration + 1);
  expect(feed.snapshot().lastAcknowledgedJournalSequence).toBeNull();
  expect(feed.latestRequiredReadVisibility()).toBeUndefined();
});

it('does not interpret an arbitrary database error message as a retention gap', async () => {
  const db: ChangeJournalDatabase = {
    transaction: async () => {
      throw new Error('journal retention gap from an unrelated database failure');
    },
  };
  const feed = new ChangeJournalReader(db, { pollMs: 100, pageSize: 10 });
  await feed.poll();
  expect(feed.snapshot().state).toBe('BOOTSTRAPPING');
  expect(feed.healthReport().state).toBe('SOURCE_UNTRUSTED');
});
