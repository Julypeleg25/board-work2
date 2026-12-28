import { beforeEach, describe, expect, it } from 'vitest';
import { metricsRegistry } from '../../src/metrics/metrics.registry';
import { measureJobBatch, reportLeader, reportVerifyResult } from '../../src/metrics/metrics.utils';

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

  it('counts the rows a job batch handled and times it', async () => {
    expect(await measureJobBatch('0', 'queue drain', async () => 12)).toBe(12);
    await measureJobBatch('0', 'queue drain', async () => 3);

    expect(await fetchValue('eagles_db_job_handled_rows_total', { reality: '0', job: 'queue drain' })).toBe(
      15,
    );
    expect(await metricsRegistry.getSingleMetricAsString('eagles_db_job_batch_duration_seconds')).toContain(
      'eagles_db_job_batch_duration_seconds_count{reality="0",job="queue drain"} 2',
    );
  });

  it('counts a failed job batch and passes the error on', async () => {
    const failure = new Error('no connection');

    await expect(
      measureJobBatch('1', 'change-log cleanup', async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(
      await fetchValue('eagles_db_job_failures_total', { reality: '1', job: 'change-log cleanup' }),
    ).toBe(1);
  });

  it('reports the leader flag of a reality', async () => {
    reportLeader('0', true);
    reportLeader('1', false);

    expect(await fetchValue('eagles_db_leader', { reality: '0' })).toBe(1);
    expect(await fetchValue('eagles_db_leader', { reality: '1' })).toBe(0);
  });

  it('reports each check and the queue state of a verify', async () => {
    reportVerifyResult('0', {
      checks: [
        { name: 'first check', passed: true, detail: '' },
        { name: 'second check', passed: false, detail: 'why' },
      ],
      queue: { queuedRows: 5, failingRows: 2, oldestAgeSeconds: 42.5 },
    });

    expect(await fetchValue('eagles_db_check_passed', { reality: '0', check: 'first check' })).toBe(1);
    expect(await fetchValue('eagles_db_check_passed', { reality: '0', check: 'second check' })).toBe(0);
    expect(await fetchValue('eagles_db_queue_rows', { reality: '0', state: 'queued' })).toBe(5);
    expect(await fetchValue('eagles_db_queue_rows', { reality: '0', state: 'failing' })).toBe(2);
    expect(await fetchValue('eagles_db_queue_oldest_age_seconds', { reality: '0' })).toBe(42.5);
  });
});
