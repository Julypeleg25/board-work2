import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';
import {
  POLL_INTERVAL_MS,
  POLL_RETRY_DELAY_MS,
} from '../../../src/database/change-log/database-change-monitor.constants';
import type { ChangeLogReadResult } from '../../../src/database/change-log/read-change-log.types';
import { createMockClock, type MockDelay } from '../../helpers/mock-delay';
import { createChange } from '../../helpers/test-data';

const mocks = vi.hoisted(() => ({
  delay: undefined as unknown as MockDelay,
  readChangeLog: vi.fn(),
}));

vi.mock('node:timers/promises', () => ({
  setTimeout: (...delayArguments: Parameters<MockDelay>) => mocks.delay(...delayArguments),
}));
vi.mock('../../../src/database/change-log/read-change-log', () => ({ readChangeLog: mocks.readChangeLog }));

const pollResult = (overrides: Partial<ChangeLogReadResult> = {}): ChangeLogReadResult => ({
  changes: [],
  changeDetectionDelaySeconds: 0,
  nextReadPosition: '10:10:',
  walLsn: '0/64',
  ...overrides,
});

describe('DatabaseChangeMonitor', () => {
  let delaysMs: number[];

  const runPolls = async (pollOutcomes: (ChangeLogReadResult | Error)[]) => {
    const shutdownController = new AbortController();
    const transaction = vi.fn((callback: (transaction: Knex.Transaction) => unknown) =>
      callback({} as Knex.Transaction),
    );
    const listeners = { onDatabaseChanges: vi.fn(), onResumeFetches: vi.fn() };
    const monitor = new DatabaseChangeMonitor({ transaction } as unknown as Knex, shutdownController.signal);
    const events: string[] = [];
    let pollIndex = 0;

    listeners.onDatabaseChanges.mockImplementation(() => events.push('changes'));
    listeners.onResumeFetches.mockImplementation(() => events.push('resume'));
    mocks.readChangeLog.mockImplementation(async () => {
      const pollOutcome = pollOutcomes[pollIndex++];
      if (pollOutcome instanceof Error) throw pollOutcome;

      return pollOutcome;
    });
    const mockClock = createMockClock();
    delaysMs = mockClock.clock.delaysMs;
    mocks.delay = async (...delayArguments) => {
      await mockClock.delay(...delayArguments);
      if (pollIndex >= pollOutcomes.length) shutdownController.abort();
    };

    monitor.start(listeners);
    await monitor.waitForPollingToStop();

    return { monitor, listeners, transaction, events };
  };

  beforeEach(() => Logger.overrideLogger(false));

  afterEach(() => {
    vi.restoreAllMocks();
    mocks.readChangeLog.mockReset();
  });

  it('is neither ready nor available before the first poll', () => {
    const monitor = new DatabaseChangeMonitor({} as Knex, new AbortController().signal);

    expect(monitor.isReady()).toBe(false);
    expect(monitor.isChangePollingAvailable()).toBe(false);
    expect(monitor.getLatestChangeLsn()).toBeUndefined();
  });

  it('becomes ready after the first poll and lets waiting fetches start, without reporting changes', async () => {
    const { monitor, listeners, transaction } = await runPolls([pollResult()]);

    expect(monitor.isReady()).toBe(true);
    expect(monitor.isChangePollingAvailable()).toBe(true);
    expect(monitor.getLatestChangeLsn()).toBe('0/64');
    expect(listeners.onResumeFetches).toHaveBeenCalledTimes(1);
    expect(listeners.onDatabaseChanges).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'repeatable read',
      readOnly: true,
    });
  });

  it('polls at the poll interval and continues each poll from where the previous one ended', async () => {
    await runPolls([
      pollResult({ nextReadPosition: '10:10:' }),
      pollResult({ nextReadPosition: '12:12:' }),
      pollResult({ nextReadPosition: '15:15:' }),
    ]);

    expect(mocks.readChangeLog.mock.calls.map(([, previousReadPosition]) => previousReadPosition)).toEqual([
      undefined,
      '10:10:',
      '12:12:',
    ]);
    expect(delaysMs).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  });

  it('logs the LSN and the poll interval when polling starts', async () => {
    const log = vi.spyOn(Logger.prototype, 'log');

    await runPolls([pollResult(), pollResult({ walLsn: '0/C8' })]);

    expect(log).toHaveBeenCalledExactlyOnceWith({
      message: 'Database change polling started',
      lsn: '0/64',
      pollIntervalMs: POLL_INTERVAL_MS,
    });
  });

  it('reports only the changes and records the LSN readers must replay', async () => {
    const changes = [createChange({ entityId: '101' }), createChange({ entityId: '102' })];
    const { monitor, listeners } = await runPolls([pollResult(), pollResult({ changes, walLsn: '0/C8' })]);

    expect(listeners.onDatabaseChanges).toHaveBeenCalledExactlyOnceWith({ changes });
    expect(monitor.getLatestChangeLsn()).toBe('0/C8');
  });

  it('records the latest change LSN before the listeners are told about the changes', async () => {
    const shutdownController = new AbortController();
    const transaction = vi.fn((callback: (transaction: Knex.Transaction) => unknown) =>
      callback({} as Knex.Transaction),
    );
    const monitor = new DatabaseChangeMonitor({ transaction } as unknown as Knex, shutdownController.signal);
    const latestChangeLsns: (string | undefined)[] = [];
    const pollResults = [pollResult(), pollResult({ changes: [createChange()], walLsn: '0/C8' })];
    mocks.readChangeLog.mockImplementation(async () => pollResults.shift());
    mocks.delay = async () => {
      if (pollResults.length === 0) shutdownController.abort();
    };

    monitor.start({
      onDatabaseChanges: () => latestChangeLsns.push(monitor.getLatestChangeLsn()),
      onResumeFetches: vi.fn(),
    });
    await monitor.waitForPollingToStop();

    expect(latestChangeLsns).toEqual(['0/C8']);
  });

  it('keeps the latest change LSN when a poll finds no changes, so reads do not wait for unrelated writes', async () => {
    const { monitor } = await runPolls([pollResult({ walLsn: '0/64' }), pollResult({ walLsn: '0/384' })]);

    expect(monitor.getLatestChangeLsn()).toBe('0/64');
  });

  it('becomes unavailable on a failed poll, retries after the retry delay and resumes fetches on recovery', async () => {
    const error = vi.spyOn(Logger.prototype, 'error');
    const { monitor, listeners } = await runPolls([
      pollResult(),
      new Error('connection lost'),
      new Error('connection lost'),
      pollResult({ nextReadPosition: '12:12:' }),
    ]);

    expect(delaysMs).toEqual([POLL_INTERVAL_MS, POLL_RETRY_DELAY_MS, POLL_RETRY_DELAY_MS, POLL_INTERVAL_MS]);
    expect(error).toHaveBeenCalledTimes(2);
    expect(listeners.onResumeFetches).toHaveBeenCalledTimes(2);
    expect(monitor.isChangePollingAvailable()).toBe(true);
    expect(mocks.readChangeLog.mock.calls[3][1]).toBe('10:10:');
  });

  it('stays ready but unavailable while polls fail', async () => {
    const { monitor } = await runPolls([pollResult(), new Error('connection lost')]);

    expect(monitor.isChangePollingAvailable()).toBe(false);
    expect(monitor.isReady()).toBe(true);
  });

  it('reports the changes of the recovering poll before it resumes waiting fetches', async () => {
    const { events } = await runPolls([
      pollResult(),
      new Error('connection lost'),
      pollResult({ changes: [createChange()], walLsn: '0/C8' }),
    ]);

    expect(events).toEqual(['resume', 'changes', 'resume']);
  });

  it('stops quietly when a poll fails because the service is shutting down', async () => {
    const error = vi.spyOn(Logger.prototype, 'error');
    const shutdownController = new AbortController();
    const transaction = vi.fn(async () => {
      shutdownController.abort();
      throw new Error('Connection terminated');
    });
    const monitor = new DatabaseChangeMonitor({ transaction } as unknown as Knex, shutdownController.signal);

    monitor.start({ onDatabaseChanges: vi.fn(), onResumeFetches: vi.fn() });
    await monitor.waitForPollingToStop();

    expect(error).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
