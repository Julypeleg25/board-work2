import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { fetchChangeLog } from '../../../src/database/change-log/fetch-change-log';
import type {
  ChangeLogCursor,
  ChangeLogFetchResult,
} from '../../../src/database/change-log/fetch-change-log.types';
import { createTestKnex, ID, loadHerdFixture } from '../../fixtures/herd-fixture';

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

beforeEach(async () => {
  await db.raw('TRUNCATE board.change_log, board.eagle_sync_queue');
});

afterAll(() => db.destroy());

const fetchChangeLogInSnapshot = (previousCursor?: ChangeLogCursor): Promise<ChangeLogFetchResult> =>
  db.transaction((transaction) => fetchChangeLog(transaction, previousCursor), {
    isolationLevel: 'repeatable read',
    readOnly: true,
  });

const updateEagleRemark = async (eagleId: string, remark: string): Promise<void> => {
  await db.raw('UPDATE herd.eagle SET remark = ? WHERE id = ?', [remark, eagleId]);
};

describe('fetchChangeLog against the board change log', () => {
  it('returns no changes and a cursor at the oldest open transaction when the log is empty', async () => {
    const { changes, nextCursor } = await fetchChangeLogInSnapshot();

    expect(changes).toEqual([]);
    expect(nextCursor.oldestOpenTransactionId).toMatch(/^\d+$/);
    expect(nextCursor.previousSequences.size).toBe(0);
  });

  it('returns the change event of a source write committed after the cursor was read', async () => {
    const { nextCursor } = await fetchChangeLogInSnapshot();

    await updateEagleRemark(ID.e1, 'written after the first cursor');

    const { changes, nextCursor: cursorAfterWrite } = await fetchChangeLogInSnapshot(nextCursor);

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
    const { nextCursor } = await fetchChangeLogInSnapshot();

    await updateEagleRemark(ID.e1, 'written before the second cursor');

    const { changes, nextCursor: cursorAfterWrite } = await fetchChangeLogInSnapshot(nextCursor);
    const { changes: repeatedChanges } = await fetchChangeLogInSnapshot(cursorAfterWrite);

    expect(changes).toHaveLength(1);
    expect(repeatedChanges).toEqual([]);
  });

  it('returns the change of a transaction that was still open at the previous read, once, after it commits', async () => {
    const { nextCursor } = await fetchChangeLogInSnapshot();
    const openTransaction = await db.transaction();

    await openTransaction.raw('UPDATE herd.eagle SET remark = ? WHERE id = ?', ['committed late', ID.e1]);
    await updateEagleRemark(ID.e2, 'committed first');

    const whileOpen = await fetchChangeLogInSnapshot(nextCursor);

    await openTransaction.commit();

    const afterCommit = await fetchChangeLogInSnapshot(whileOpen.nextCursor);
    const repeated = await fetchChangeLogInSnapshot(afterCommit.nextCursor);

    expect(whileOpen.changes.map(({ changedId }) => changedId)).toEqual([ID.e2]);
    expect(afterCommit.changes.map(({ changedId }) => changedId)).toEqual([ID.e1]);
    expect(repeated.changes).toEqual([]);
  });
});
