import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Log } from '../../src/common/log.types';
import { repeatMaintenanceJobUntilAborted } from '../../src/maintenance/job-loop';
import type { MaintenanceJob, RunJobOnce } from '../../src/maintenance/maintenance.types';

const LONG_INTERVAL_MS = 60_000;
const SHORT_INTERVAL_MS = 1;

const createJob = (intervalMs: number): MaintenanceJob => ({
  name: 'test job',
  statement: '',
  rowLimit: 10,
  parametersAfterRowLimit: [],
  intervalMs,
});

let abortController: AbortController;

describe('repeatMaintenanceJobUntilAborted', () => {
  beforeEach(() => {
    abortController = new AbortController();
  });

  afterEach(() => {
    abortController.abort();
  });

  it('runs again at once while a run handles as many rows as its limit, then waits for the interval', async () => {
    const handledRowCounts = [10, 10, 3];
    const runJobOnce = vi.fn(async () => handledRowCounts.shift() ?? 0);
    const finished = repeatMaintenanceJobUntilAborted(
      createJob(LONG_INTERVAL_MS),
      runJobOnce,
      vi.fn(),
      abortController.signal,
    );

    await vi.waitFor(() => expect(runJobOnce).toHaveBeenCalledTimes(3));

    abortController.abort();
    await finished;

    expect(runJobOnce).toHaveBeenCalledTimes(3);
  });

  it('runs again after each interval', async () => {
    const runJobOnce = vi.fn(async () => 0);
    const finished = repeatMaintenanceJobUntilAborted(
      createJob(SHORT_INTERVAL_MS),
      runJobOnce,
      vi.fn(),
      abortController.signal,
    );

    await vi.waitFor(() => expect(runJobOnce.mock.calls.length).toBeGreaterThan(3));

    abortController.abort();
    await finished;
  });

  it('logs a failed run and runs again after the interval', async () => {
    const log = vi.fn<Log>();
    const runJobOnce = vi
      .fn<RunJobOnce>()
      .mockRejectedValueOnce(new Error('no connection'))
      .mockResolvedValue(0);
    const finished = repeatMaintenanceJobUntilAborted(
      createJob(SHORT_INTERVAL_MS),
      runJobOnce,
      log,
      abortController.signal,
    );

    await vi.waitFor(() => expect(runJobOnce.mock.calls.length).toBeGreaterThan(1));

    abortController.abort();
    await finished;

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('error', 'A maintenance job failed', {
      job: 'test job',
      error: expect.objectContaining({ message: 'no connection' }),
    });
  });

  it('waits for the current run when it is aborted and starts no other', async () => {
    let finishCurrentRun = (): void => undefined;
    const runJobOnce = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          finishCurrentRun = () => resolve(10);
        }),
    );
    let isFinished = false;
    const finished = repeatMaintenanceJobUntilAborted(
      createJob(SHORT_INTERVAL_MS),
      runJobOnce,
      vi.fn(),
      abortController.signal,
    ).then(() => {
      isFinished = true;
    });

    await vi.waitFor(() => expect(runJobOnce).toHaveBeenCalledTimes(1));

    abortController.abort();
    await Promise.resolve();

    expect(isFinished).toBe(false);

    finishCurrentRun();
    await finished;

    expect(runJobOnce).toHaveBeenCalledTimes(1);
  });
});
