import { describe, expect, it } from 'vitest';
import { CHANGE_KIND } from '../../../src/database/change-log/change-event.constants';
import { fetchChangeLog } from '../../../src/database/change-log/fetch-change-log';
import type { ChangeLogCursor } from '../../../src/database/change-log/fetch-change-log.types';
import { createMockTransaction } from '../../helpers/mock-database';

const oldestOpenTransaction = (transactionId: string) => ({
  oldest_open_transaction_id: transactionId,
});
const changeLogRow = (sequence: string, eagleId: string) => ({
  sequence,
  kind: CHANGE_KIND.EAGLE,
  eagle_id: eagleId,
  keys: [`eagle:${eagleId}`],
  impact: 3,
  changed_fields: null,
  source_table: null,
});
const cursor = (transactionId: string, ...previousSequences: string[]): ChangeLogCursor => ({
  oldestOpenTransactionId: transactionId,
  previousSequences: new Set(previousSequences),
});

describe('fetchChangeLog', () => {
  it('returns on the first poll the rows of the transactions that are still open or newer', async () => {
    const { raw, transaction } = createMockTransaction(
      [oldestOpenTransaction('10')],
      [changeLogRow('1', '101'), changeLogRow('2', '102')],
    );

    const result = await fetchChangeLog(transaction);

    expect(result.changes.map((change) => change.changedId)).toEqual(['101', '102']);
    expect(result.nextCursor).toEqual(cursor('10', '1', '2'));
    expect(raw.mock.calls[1][1]).toEqual(['10']);
  });

  it('reads from the oldest transaction that was open at the previous poll', async () => {
    const { raw, transaction } = createMockTransaction(
      [oldestOpenTransaction('12')],
      [changeLogRow('1', '101'), changeLogRow('2', '102'), changeLogRow('3', '103')],
    );

    const result = await fetchChangeLog(transaction, cursor('10'));

    expect(raw.mock.calls[1][1]).toEqual(['10']);
    expect(result.changes.map((change) => change.changedId)).toEqual(['101', '102', '103']);
    expect(result.nextCursor).toEqual(cursor('12', '1', '2', '3'));
  });

  it('returns a row once, although it is read again while an older transaction is still open', async () => {
    const { transaction } = createMockTransaction(
      [oldestOpenTransaction('10')],
      [changeLogRow('1', '101'), changeLogRow('2', '102')],
    );

    const result = await fetchChangeLog(transaction, cursor('10', '1'));

    expect(result.changes.map((change) => change.changedId)).toEqual(['102']);
    expect(result.nextCursor).toEqual(cursor('10', '1', '2'));
  });

  it('forgets the rows that are no longer read again', async () => {
    const { transaction } = createMockTransaction([oldestOpenTransaction('20')], [changeLogRow('3', '103')]);

    const result = await fetchChangeLog(transaction, cursor('15', '1', '2'));

    expect(result.nextCursor).toEqual(cursor('20', '3'));
  });
});
