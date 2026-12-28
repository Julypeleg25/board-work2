import type { Registry } from 'prom-client';
import type { Stop } from '../common/stop.types';
import type { HealthReport } from '../health/health.types';

export interface HttpServerOptions {
  readonly port: number;
  readonly readHealth: () => HealthReport;
  readonly metricsRegistry: Registry;
}

export interface HttpServer {
  readonly port: number;
  readonly stop: Stop;
}

export interface HttpReply {
  readonly statusCode: number;
  readonly contentType: string;
  readonly body: string;
}
