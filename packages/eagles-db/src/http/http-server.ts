import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HEALTH_STATUS } from '../health/health.constants';
import { HEALTH_PATH, JSON_CONTENT_TYPE, METRICS_PATH, TEXT_CONTENT_TYPE } from './http-server.constants';
import type { HttpReply, HttpServer, HttpServerOptions } from './http-server.types';

const getReply = async (
  path: string | undefined,
  { readHealth, metricsRegistry }: HttpServerOptions,
): Promise<HttpReply> => {
  if (path === HEALTH_PATH) {
    const health = readHealth();

    return {
      statusCode: health.status === HEALTH_STATUS.ok ? 200 : 503,
      contentType: JSON_CONTENT_TYPE,
      body: JSON.stringify(health),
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

export const startHttpServer = async (options: HttpServerOptions): Promise<HttpServer> => {
  const server = createServer((request, response) => {
    void getReply(request.url, options)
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
    stop: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
};
