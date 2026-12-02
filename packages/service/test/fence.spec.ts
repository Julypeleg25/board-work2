import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeRequiredReadVisibility, remainingReadVisibility } from '../src/consistency/read-visibility';
import type { RequiredReadVisibility } from '../src/consistency/read-visibility.types';
import { StartupDatabaseSourceGuard } from '../src/consistency/database-source-guard';
import {
  parseLsn,
  InvalidDatabaseReplicationStateError,
} from '../src/consistency/database-replication-state';
import type { DatabaseReplicationState } from '../src/consistency/database-replication-state.types';

/** Replication state for cluster S, timeline 2, on a replica unless overridden. */
const createReplicationState = (
  overrides: Partial<DatabaseReplicationState> = {},
): DatabaseReplicationState => ({
  standby: true,
  lsn: 100n,
  systemId: 'S',
  timeline: 2,
  serverAddress: '10.0.0.2',
  ...overrides,
});

const fence = (lsn: bigint, extra: Partial<RequiredReadVisibility> = {}): RequiredReadVisibility => ({
  databaseSourceId: 'S/1',
  lsn,
  observedOnStandby: false,
  xmax: 10n,
  ...extra,
});

describe('LSN values', () => {
  it.each(['1/2/3', '100000000/0', '0/100000000', '-1/0', '0x1/0', '1/', '/1', '1/2\n', '1/ 2'])(
    'rejects malformed or overflowing WAL position %j',
    (value) => {
      expect(() => parseLsn(value)).toThrow(InvalidDatabaseReplicationStateError);
    },
  );
  it('preserves every bit at the PostgreSQL WAL position boundary', () => {
    expect(parseLsn('ffffffff/ffffffff')).toBe((1n << 64n) - 1n);
    expect(parseLsn('0/0')).toBe(0n);
  });
  it('parses pg_lsn text and orders positions numerically', () => {
    expect(parseLsn('16/B374D848')).toBe((0x16n << 32n) | 0xb374d848n);
    expect(parseLsn('1/0') > parseLsn('0/FFFFFFFF')).toBe(true);
  });
});

describe('fences', () => {
  it('keeps the maximum position and xmax per lineage, and remembers any standby observation', () => {
    const merged = mergeRequiredReadVisibility(
      fence(5n, { xmax: 30n }),
      fence(9n, { observedOnStandby: true, xmax: 20n }),
    );
    expect(merged).toEqual(fence(9n, { observedOnStandby: true, xmax: 30n }));
  });

  it('lets a mark from another lineage replace the fence', () => {
    expect(mergeRequiredReadVisibility(fence(50n), fence(1n, { databaseSourceId: 'S/2' }))).toEqual(
      fence(1n, { databaseSourceId: 'S/2' }),
    );
  });

  it('is covered by a read at or after its position on its lineage only', () => {
    expect(remainingReadVisibility(fence(9n), 'S/1', 9n)).toBeUndefined();
    expect(remainingReadVisibility(fence(9n), 'S/1', 8n)).toEqual(fence(9n));
    expect(remainingReadVisibility(fence(9n), 'S/2', 99n)).toEqual(fence(9n));
  });
});

afterEach(() => vi.useRealTimers());

describe('pinned database source', () => {
  it('pins the primary lineage at start-up and rejects everything after the primary changes lineage', async () => {
    vi.useFakeTimers();
    let primary = createReplicationState({ standby: false, serverAddress: '10.0.0.1' });
    const divergences: string[] = [];
    const guard = new StartupDatabaseSourceGuard(
      async () => primary,
      60_000,
      (observed) => divergences.push(observed),
    );
    expect(guard.checkDatabaseSource(createReplicationState())).toBe('rejected'); // startup source not known yet
    await guard.start();
    expect(guard.acceptedDatabaseSourceId).toBe('S/2');
    expect(guard.checkDatabaseSource(createReplicationState())).toBe('accepted');
    expect(guard.checkDatabaseSource(createReplicationState({ timeline: 1 }))).toBe('rejected');

    primary = createReplicationState({ standby: false, timeline: 3 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(divergences).toEqual(['S/3']);
    expect(guard.checkDatabaseSource(createReplicationState())).toBe('rejected');
    guard.stop();
  });
});
