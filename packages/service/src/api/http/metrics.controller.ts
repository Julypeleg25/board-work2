import { Controller, Get, Header } from '@nestjs/common';

import { metricsRegistry } from '../../common/metrics/metrics.registry';

// Used only for metrics collection.
@Controller()
export class MetricsController {
  @Get('metrics')
  @Header('Content-Type', metricsRegistry.contentType)
  getMetrics(): Promise<string> {
    return metricsRegistry.metrics();
  }
}
