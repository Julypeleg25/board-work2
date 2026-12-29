import type { Registry } from 'prom-client';
import type { HealthReport } from '../health/health.types';

export interface HealthAndMetricsServerOptions {
  readonly port: number;
  readonly getHealthReport: () => HealthReport;
  readonly metricsRegistry: Registry;
}

export interface HealthAndMetricsServer {
  readonly port: number;
  readonly close: () => Promise<void>;
}

export interface HttpReply {
  readonly statusCode: number;
  readonly contentType: string;
  readonly body: string;
}
