import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CHANGE_KIND, QUERY_IMPACT } from '../../../src/database/change-log/change-event.constants';
import { fetchChangeLog } from '../../../src/database/change-log/fetch-change-log';
import type {
  ChangeLogCursor,
  ChangeLogFetchResult,
} from '../../../src/database/change-log/fetch-change-log.types';
import {
  ALL_FILTER_OPTIONS_KEY,
  EAGLE_SELECTION_KEY_PREFIX,
} from '../../../src/eagle-selection/eagle-selection-keys.constants';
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

  it('writes the keys and the impact the service listens for when a preset, a wolf or an otter changes', async () => {
    const { nextCursor } = await fetchChangeLogInSnapshot();

    await db.raw(`UPDATE herd.preset SET "owlIds" = '{402}' WHERE id = 'p1'`);
    await db.raw(`UPDATE herd.wolf SET name = 'Pack A renamed' WHERE id = '701'`);
    await db.raw(`UPDATE herd.otter SET name = 'River renamed' WHERE id = '601'`);

    const { changes } = await fetchChangeLogInSnapshot(nextCursor);

    expect(changes).toContainEqual(
      expect.objectContaining({
        kind: CHANGE_KIND.FINDER_SELECTION,
        changedId: 'p1',
        changeKeys: [`${EAGLE_SELECTION_KEY_PREFIX.PRESET}:p1`],
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        kind: CHANGE_KIND.SOURCE_ROW,
        changeKeys: [`${EAGLE_SELECTION_KEY_PREFIX.WOLF}:701`],
        queryImpact: QUERY_IMPACT.BOARD,
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        kind: CHANGE_KIND.SOURCE_ROW,
        changeKeys: [ALL_FILTER_OPTIONS_KEY],
        queryImpact: QUERY_IMPACT.FILTER_OPTIONS,
      }),
    );
  });
});
