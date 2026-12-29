import { beforeEach, describe, expect, it } from 'vitest';
import { metricsRegistry } from '../../src/metrics/metrics.registry';
import { measureJobRun, reportVerifyResult } from '../../src/metrics/metrics.utils';

const fetchValue = async (name: string, labels: Record<string, string>): Promise<number | undefined> => {
  const metric = (await metricsRegistry.getMetricsAsJSON()).find((found) => found.name === name);

  return metric?.values.find((value) =>
    Object.entries(labels).every(([label, expected]) => value.labels[label] === expected),
  )?.value;
};

describe('the metrics', () => {
  beforeEach(() => {
    metricsRegistry.resetMetrics();
  });

  it('counts the rows a job run handled and times it', async () => {
    expect(await measureJobRun('opr', 'queue drain', async () => 12)).toBe(12);
    await measureJobRun('opr', 'queue drain', async () => 3);

    expect(await fetchValue('eagles_db_job_handled_rows_total', { reality: 'opr', job: 'queue drain' })).toBe(
      15,
    );
    expect(await metricsRegistry.getSingleMetricAsString('eagles_db_job_batch_duration_seconds')).toContain(
      'eagles_db_job_batch_duration_seconds_count{reality="opr",job="queue drain"} 2',
    );
  });

  it('counts a failed job run and passes the error on', async () => {
    const failure = new Error('no connection');

    await expect(
      measureJobRun('drl', 'change-log cleanup', async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(
      await fetchValue('eagles_db_job_failures_total', { reality: 'drl', job: 'change-log cleanup' }),
    ).toBe(1);
  });

  it('reports each check and the queue state of a verify', async () => {
    reportVerifyResult('opr', {
      checks: [
        { name: 'first check', passed: true },
        { name: 'second check', passed: false, detail: 'why' },
      ],
      syncQueue: { queuedRows: 5, failingRows: 2, oldestAgeSeconds: 42.5 },
    });

    expect(await fetchValue('eagles_db_check_passed', { reality: 'opr', check: 'first check' })).toBe(1);
    expect(await fetchValue('eagles_db_check_passed', { reality: 'opr', check: 'second check' })).toBe(0);
    expect(await fetchValue('eagles_db_queue_rows', { reality: 'opr', state: 'queued' })).toBe(5);
    expect(await fetchValue('eagles_db_queue_rows', { reality: 'opr', state: 'failing' })).toBe(2);
    expect(await fetchValue('eagles_db_queue_oldest_age_seconds', { reality: 'opr' })).toBe(42.5);
  });
});
