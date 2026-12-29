import { describe, expect, it } from 'vitest';
import { MetricsController } from '../../../src/api/http/metrics.controller';
import { syncQueueRowsMetric } from '../../../src/common/metrics/metrics';

describe('MetricsController', () => {
  it('returns the process metrics and the metrics of the service as text', async () => {
    syncQueueRowsMetric.set({ reality: 'opr' }, 3);

    const metrics = await new MetricsController().getMetrics();

    expect(metrics).toContain('process_cpu_user_seconds_total');
    expect(metrics).toContain('eagles_db_sync_queue_rows{reality="opr"} 3');
  });
});
