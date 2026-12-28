import { setTimeout as wait } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import type { Log } from '../../src/common/log.types';
import { startJobLoop } from '../../src/maintenance/job-loop';
import type { MaintenanceJob } from '../../src/maintenance/maintenance.types';

const job = (intervalMs: number): MaintenanceJob => ({
  name: 'test job',
  statement: '',
  batchRows: 10,
  intervalMs,
});

describe('startJobLoop', () => {
  it('runs the next batch at once while a batch comes back full, then waits for the interval', async () => {
    const batches = [10, 10, 3];
    const runBatch = vi.fn(async () => batches.shift() ?? 0);
    const stop = startJobLoop(job(60_000), runBatch, vi.fn());

    await wait(30);

    expect(runBatch).toHaveBeenCalledTimes(3);

    await stop();
  });

  it('runs again after each interval', async () => {
    const runBatch = vi.fn(async () => 0);
    const stop = startJobLoop(job(10), runBatch, vi.fn());

    await wait(100);
    await stop();

    expect(runBatch.mock.calls.length).toBeGreaterThan(3);
  });

  it('reports a failed batch and runs again after the interval', async () => {
    const log = vi.fn<Log>();
    const runBatch = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error('no connection'))
      .mockResolvedValue(0);
    const stop = startJobLoop(job(10), runBatch, log);

    await wait(60);
    await stop();

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('error', 'A maintenance job failed', {
      job: 'test job',
      error: expect.objectContaining({ message: 'no connection' }),
    });
    expect(runBatch.mock.calls.length).toBeGreaterThan(1);
  });

  it('waits for the running batch when it is stopped and starts no other', async () => {
    let finishBatch = (): void => undefined;
    let isBatchFinished = false;
    const runBatch = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          finishBatch = () => {
            isBatchFinished = true;
            resolve(10);
          };
        }),
    );
    const stop = startJobLoop(job(10), runBatch, vi.fn());

    await wait(10);

    const stopped = stop();

    await wait(10);
    finishBatch();
    await stopped;

    expect(isBatchFinished).toBe(true);
    expect(runBatch).toHaveBeenCalledTimes(1);
  });
});
