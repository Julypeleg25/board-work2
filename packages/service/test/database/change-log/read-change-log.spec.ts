import { describe, expect, it } from 'vitest';
import { CHANGE_KIND } from '../../../src/database/change-log/change-event.constants';
import { readChangeLog } from '../../../src/database/change-log/read-change-log';
import { createMockTransaction } from '../../helpers/mock-database';

const PRIMARY_WAL_ROW = { lsn: '0/64' };
const changeLogRow = (eagleId: string, detectionDelaySeconds: number) => ({
  kind: CHANGE_KIND.EAGLE,
  eagle_id: eagleId,
  keys: [`eagle:${eagleId}`],
  impact: 3,
  changed_fields: null,
  source_table: null,
  detection_delay_seconds: detectionDelaySeconds,
});

describe('readChangeLog', () => {
  it('reads no rows on the first poll and only records where to continue from', async () => {
    const { raw, transaction } = createMockTransaction([{ read_position: '10:10:' }], [PRIMARY_WAL_ROW]);

    await expect(readChangeLog(transaction)).resolves.toEqual({
      changes: [],
      changeDetectionDelaySeconds: 0,
      nextReadPosition: '10:10:',
      walLsn: '0/64',
    });
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it('skips the row query when the database snapshot has not moved since the previous poll', async () => {
    const { raw, transaction } = createMockTransaction([{ read_position: '10:10:' }], [PRIMARY_WAL_ROW]);

    const result = await readChangeLog(transaction, '10:10:');

    expect(result.changes).toEqual([]);
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it('reads the rows written since the previous position and reports the longest detection delay', async () => {
    const { raw, transaction } = createMockTransaction(
      [{ read_position: '12:12:' }],
      [changeLogRow('101', 0.2), changeLogRow('102', 0.7), changeLogRow('103', 0.4)],
      [PRIMARY_WAL_ROW],
    );

    const result = await readChangeLog(transaction, '10:10:');

    expect(raw.mock.calls[1][1]).toEqual(['10:10:', '10:10:']);
    expect(result.changes.map((change) => change.entityId)).toEqual(['101', '102', '103']);
    expect(result.changeDetectionDelaySeconds).toBe(0.7);
    expect(result.nextReadPosition).toBe('12:12:');
  });

  it('reads the WAL LSN after the rows, so readers wait for everything the rows describe', async () => {
    const { raw, transaction } = createMockTransaction(
      [{ read_position: '12:12:' }],
      [changeLogRow('101', 0.1)],
      [PRIMARY_WAL_ROW],
    );

    const result = await readChangeLog(transaction, '10:10:');

    expect(result.walLsn).toBe('0/64');
    const statements = raw.mock.calls.map(([statement]) => String(statement));
    expect(statements[0]).toContain('pg_current_snapshot');
    expect(statements[1]).toContain('board.change_log');
    expect(statements[2]).toContain('pg_current_wal_insert_lsn');
  });
});
