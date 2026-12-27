import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { readChangeLog } from '../../../src/database/change-log/read-change-log';
import type {
  ChangeLogCursor,
  ChangeLogReadResult,
} from '../../../src/database/change-log/read-change-log.types';
import { FETCH_SYNC_QUEUE_STATS_SQL } from '../../../src/database/eagle-sync-queue/eagle-sync-queue.queries';
import type { EagleSyncQueueStats } from '../../../src/database/eagle-sync-queue/eagle-sync-queue.types';
import type { QueryRows } from '../../../src/database/sql.types';
import { createTestKnex, ID, loadHerdFixture } from '../../fixtures/herd-fixture';

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

beforeEach(async () => {
  await db.raw('TRUNCATE board.change_log, board.eagle_sync_queue');
});

afterAll(() => db.destroy());

const readChangeLogInSnapshot = (previousCursor?: ChangeLogCursor): Promise<ChangeLogReadResult> =>
  db.transaction((transaction) => readChangeLog(transaction, previousCursor), {
    isolationLevel: 'repeatable read',
    readOnly: true,
  });

const updateEagleRemark = async (eagleId: string, remark: string): Promise<void> => {
  await db.raw('UPDATE herd.eagle SET remark = ? WHERE id = ?', [remark, eagleId]);
};

describe('readChangeLog against the board change log', () => {
  it('returns no changes and a cursor at the oldest open transaction when the log is empty', async () => {
    const { changes, nextCursor } = await readChangeLogInSnapshot();

    expect(changes).toEqual([]);
    expect(nextCursor.oldestOpenTransactionId).toMatch(/^\d+$/);
    expect(nextCursor.previousSequences.size).toBe(0);
  });

  it('returns the change event of a source write committed after the cursor was read', async () => {
    const { nextCursor } = await readChangeLogInSnapshot();

    await updateEagleRemark(ID.e1, 'written after the first cursor');

    const { changes, nextCursor: cursorAfterWrite } = await readChangeLogInSnapshot(nextCursor);

    expect(changes).toEqual([
      {
        kind: CHANGE_KIND.EAGLE,
        changedId: ID.e1,
        changeKeys: expect.arrayContaining([`eagle:${ID.e1}`]),
        queryImpact: QUERY_IMPACT.BOARD | QUERY_IMPACT.ENTITY_DATA,
        changedFields: ['remark'],
        sourceTable: null,
      },
    ]);
    expect(cursorAfterWrite.previousSequences.size).toBe(1);
  });

  it('returns no changes when read again with the cursor of the read that returned them', async () => {
    const { nextCursor } = await readChangeLogInSnapshot();

    await updateEagleRemark(ID.e1, 'written before the second cursor');

    const { changes, nextCursor: cursorAfterWrite } = await readChangeLogInSnapshot(nextCursor);
    const { changes: repeatedChanges } = await readChangeLogInSnapshot(cursorAfterWrite);

    expect(changes).toHaveLength(1);
    expect(repeatedChanges).toEqual([]);
  });
});

describe('eagle sync queue stats query against the board sync queue', () => {
  it('returns the queued and failed row counts as numbers and the age of the oldest non-failed row in seconds', async () => {
    await db.transaction(async (transaction) => {
      await transaction.raw('SET LOCAL board.inline_limit = 0');
      await transaction.raw('UPDATE herd.eagle SET remark = ? WHERE id IN (?, ?)', [
        'queued for the stats query',
        ID.e1,
        ID.e2,
      ]);
    });

    const {
      rows: [syncQueueStats],
    } = await db.raw<QueryRows<EagleSyncQueueStats>>(FETCH_SYNC_QUEUE_STATS_SQL);

    expect(syncQueueStats).toEqual({
      queuedRowCount: 2,
      failedRowCount: 0,
      oldestNonFailedRowAgeSeconds: expect.any(Number),
    });
    expect(syncQueueStats.oldestNonFailedRowAgeSeconds).toBeGreaterThanOrEqual(0);
  });
});
