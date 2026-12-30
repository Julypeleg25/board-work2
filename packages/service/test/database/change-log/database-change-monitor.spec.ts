import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../../src/common/fetch-retry.constants';
import {
  POLL_INTERVAL_MS,
  POLLING_OUTAGE_DELAY_MS,
} from '../../../src/database/change-log/database-change-monitor.constants';
import type {
  ChangeLogCursor,
  ChangeLogFetchResult,
} from '../../../src/database/change-log/fetch-change-log.types';
import { createMockDatabasePool } from '../../helpers/mock-database';
import { createMockDelay, type MockDelay } from '../../helpers/mock-delay';
import { createChange } from '../../helpers/test-data';

const mocks = vi.hoisted(() => ({
  delay: undefined as unknown as MockDelay,
  fetchChangeLog: vi.fn(),
}));

vi.mock('node:timers/promises', () => ({
  setTimeout: (...delayArguments: Parameters<MockDelay>) => mocks.delay(...delayArguments),
}));
vi.mock('../../../src/database/change-log/fetch-change-log', () => ({
  fetchChangeLog: mocks.fetchChangeLog,
}));

const cursor = (oldestOpenTransactionId: string): ChangeLogCursor => ({
  oldestOpenTransactionId,
  previousSequences: new Set(),
});

const pollResult = (overrides: Partial<ChangeLogFetchResult> = {}): ChangeLogFetchResult => ({
  changes: [],
  nextCursor: cursor('10'),
  ...overrides,
});

describe('DatabaseChangeMonitor', () => {
  let delaysMs: number[];

  const runPolls = async (pollOutcomes: (ChangeLogFetchResult | Error)[]) => {
    const shutdownController = new AbortController();
    const { databasePool } = createMockDatabasePool();
    const listeners = { onDatabaseChanges: vi.fn(), onPollingAvailable: vi.fn(), onPollingOutage: vi.fn() };
    const monitor = new DatabaseChangeMonitor(databasePool, shutdownController.signal);
    const events: string[] = [];
    const availabilityAtResume: boolean[] = [];
    let pollIndex = 0;
    let nowMs = 0;

    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

    listeners.onDatabaseChanges.mockImplementation(() => events.push('changes'));
    listeners.onPollingAvailable.mockImplementation(() => {
      events.push('resume');
      availabilityAtResume.push(monitor.getIsChangePollingAvailable());
    });
    mocks.fetchChangeLog.mockImplementation(async () => {
      const pollOutcome = pollOutcomes[pollIndex++];
      if (pollOutcome instanceof Error) throw pollOutcome;

      return pollOutcome;
    });
    const mockDelay = createMockDelay();
    delaysMs = mockDelay.delaysMs;
    mocks.delay = async (...delayArguments) => {
      await mockDelay.delay(...delayArguments);
      nowMs += delayArguments[0];
      if (pollIndex >= pollOutcomes.length) shutdownController.abort();
    };

    await monitor.start(listeners);

    return { monitor, listeners, events, availabilityAtResume };
  };

  beforeEach(() => Logger.overrideLogger(false));

  afterEach(() => {
    vi.restoreAllMocks();
    mocks.fetchChangeLog.mockReset();
  });

  it('is not available before the first poll', () => {
    const monitor = new DatabaseChangeMonitor({} as Knex, new AbortController().signal);

    expect(monitor.getIsChangePollingAvailable()).toBe(false);
  });

  it('becomes available after the first poll and lets waiting fetches start', async () => {
    const { listeners, availabilityAtResume } = await runPolls([pollResult()]);

    expect(availabilityAtResume).toEqual([true]);
    expect(listeners.onPollingAvailable).toHaveBeenCalledTimes(1);
    expect(listeners.onDatabaseChanges).not.toHaveBeenCalled();
  });

  it('polls at the poll interval and continues each poll from where the previous one ended', async () => {
    await runPolls([
      pollResult({ nextCursor: cursor('10') }),
      pollResult({ nextCursor: cursor('12') }),
      pollResult({ nextCursor: cursor('15') }),
    ]);

    expect(mocks.fetchChangeLog.mock.calls.map(([, previousCursor]) => previousCursor)).toEqual([
      undefined,
      cursor('10'),
      cursor('12'),
    ]);
    expect(delaysMs).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  });

  it('logs the poll interval once, when polling starts', async () => {
    const log = vi.spyOn(Logger.prototype, 'log');

    await runPolls([pollResult(), pollResult()]);

    expect(log).toHaveBeenCalledExactlyOnceWith({
      message: 'Database change polling started',
      pollIntervalMs: POLL_INTERVAL_MS,
    });
  });

  it('reports the changes of a poll to the listeners', async () => {
    const changes = [createChange({ changedId: '101' }), createChange({ changedId: '102' })];
    const { listeners } = await runPolls([pollResult(), pollResult({ changes })]);

    expect(listeners.onDatabaseChanges).toHaveBeenCalledExactlyOnceWith(changes);
  });

  it('becomes unavailable on a failed poll, retries after the retry delay and resumes fetches on recovery', async () => {
    const error = vi.spyOn(Logger.prototype, 'error');
    const { listeners, availabilityAtResume } = await runPolls([
      pollResult(),
      new Error('connection lost'),
      new Error('connection lost'),
      pollResult({ nextCursor: cursor('12') }),
    ]);

    expect(delaysMs).toEqual([
      POLL_INTERVAL_MS,
      FAILED_FETCH_RETRY_DELAY_MS,
      FAILED_FETCH_RETRY_DELAY_MS,
      POLL_INTERVAL_MS,
    ]);
    expect(error).toHaveBeenCalledTimes(2);
    expect(listeners.onPollingAvailable).toHaveBeenCalledTimes(2);
    expect(availabilityAtResume).toEqual([true, true]);
    expect(mocks.fetchChangeLog.mock.calls[3][1]).toEqual(cursor('10'));
  });

  it('is unavailable once shutdown has begun, so no new fetch starts', async () => {
    const { monitor, availabilityAtResume } = await runPolls([pollResult()]);

    expect(availabilityAtResume).toEqual([true]);
    expect(monitor.getIsChangePollingAvailable()).toBe(false);
  });

  it('is unavailable while polls fail', async () => {
    const { monitor } = await runPolls([pollResult(), new Error('connection lost')]);

    expect(monitor.getIsChangePollingAvailable()).toBe(false);
  });

  it('reports an outage once the last successful poll is older than the outage delay, then on every failed poll', async () => {
    const failedPollsWithinDelay = POLLING_OUTAGE_DELAY_MS / FAILED_FETCH_RETRY_DELAY_MS;
    const failPolls = (count: number) => Array.from({ length: count }, () => new Error('connection lost'));

    const withinDelay = await runPolls([pollResult(), ...failPolls(failedPollsWithinDelay)]);
    expect(withinDelay.listeners.onPollingOutage).not.toHaveBeenCalled();

    const pastDelay = await runPolls([pollResult(), ...failPolls(failedPollsWithinDelay + 2)]);
    expect(pastDelay.listeners.onPollingOutage).toHaveBeenCalledTimes(2);
  });

  it('starts from the current end of the change log after an outage, not from where it stopped', async () => {
    const failPolls = (count: number) => Array.from({ length: count }, () => new Error('connection lost'));
    const outagePollCount = POLLING_OUTAGE_DELAY_MS / FAILED_FETCH_RETRY_DELAY_MS + 1;

    await runPolls([pollResult(), ...failPolls(3), pollResult()]);
    expect(mocks.fetchChangeLog.mock.calls.at(-1)?.[1]).toEqual(cursor('10'));
    mocks.fetchChangeLog.mockClear();

    await runPolls([pollResult(), ...failPolls(outagePollCount), pollResult()]);
    expect(mocks.fetchChangeLog.mock.calls.at(-1)?.[1]).toBeUndefined();
  });

  it('measures the outage from the last successful poll', async () => {
    const failPolls = (count: number) => Array.from({ length: count }, () => new Error('connection lost'));
    const { listeners } = await runPolls([pollResult(), ...failPolls(8), pollResult(), ...failPolls(8)]);

    expect(listeners.onPollingOutage).not.toHaveBeenCalled();
  });

  it('reports the changes of the recovering poll before it resumes waiting fetches', async () => {
    const { events } = await runPolls([
      pollResult(),
      new Error('connection lost'),
      pollResult({ changes: [createChange()] }),
    ]);

    expect(events).toEqual(['resume', 'changes', 'resume']);
  });

  it('stops quietly when a poll fails because the service is shutting down', async () => {
    const error = vi.spyOn(Logger.prototype, 'error');
    const shutdownController = new AbortController();
    const { databasePool, startTransaction } = createMockDatabasePool();
    startTransaction.mockImplementation(async () => {
      shutdownController.abort();
      throw new Error('Connection terminated');
    });
    const monitor = new DatabaseChangeMonitor(databasePool, shutdownController.signal);

    await monitor.start({
      onDatabaseChanges: vi.fn(),
      onPollingAvailable: vi.fn(),
      onPollingOutage: vi.fn(),
    });

    expect(error).not.toHaveBeenCalled();
    expect(startTransaction).toHaveBeenCalledTimes(1);
  });
});
