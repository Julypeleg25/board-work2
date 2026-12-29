import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HEALTH_STATUS } from '../health/health.constants';
import { HEALTH_PATH, JSON_CONTENT_TYPE, METRICS_PATH, TEXT_CONTENT_TYPE } from './http-server.constants';
import type { HttpReply, HealthAndMetricsServer, HealthAndMetricsServerOptions } from './http-server.types';

const getHttpReply = async (
  path: string | undefined,
  { getHealthReport, metricsRegistry }: HealthAndMetricsServerOptions,
): Promise<HttpReply> => {
  if (path === HEALTH_PATH) {
    const healthReport = getHealthReport();

    return {
      statusCode: healthReport.status === HEALTH_STATUS.ok ? 200 : 503,
      contentType: JSON_CONTENT_TYPE,
      body: JSON.stringify(healthReport),
    };
  }

  if (path === METRICS_PATH) {
    return {
      statusCode: 200,
      contentType: metricsRegistry.contentType,
      body: await metricsRegistry.metrics(),
    };
  }

  return { statusCode: 404, contentType: TEXT_CONTENT_TYPE, body: 'Not found' };
};

export const startHealthAndMetricsServer = async (
  options: HealthAndMetricsServerOptions,
): Promise<HealthAndMetricsServer> => {
  const server = createServer((request, response) => {
    void getHttpReply(request.url, options)
      .catch((): HttpReply => ({ statusCode: 500, contentType: TEXT_CONTENT_TYPE, body: 'Internal error' }))
      .then(({ statusCode, contentType, body }) => {
        response.writeHead(statusCode, { 'Content-Type': contentType }).end(body);
      });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, resolve);
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
};
