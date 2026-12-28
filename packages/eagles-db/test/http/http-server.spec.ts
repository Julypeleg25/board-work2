import { Gauge, Registry } from 'prom-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HealthReport } from '../../src/health/health.types';
import { startHttpServer } from '../../src/http/http-server';
import type { HttpServer } from '../../src/http/http-server.types';

let health: HealthReport;
let server: HttpServer;

const get = (path: string): Promise<Response> => fetch(`http://127.0.0.1:${server.port}${path}`);

describe('startHttpServer', () => {
  beforeEach(async () => {
    const metricsRegistry = new Registry();

    new Gauge({ name: 'test_gauge', help: 'A test gauge.', registers: [metricsRegistry] }).set(7);
    health = { status: 'ok', realities: { '0': [] } };
    server = await startHttpServer({ port: 0, readHealth: () => health, metricsRegistry });
  });

  afterEach(async () => {
    await server.stop();
  });

  it('answers 200 with the health report while the status is ok', async () => {
    const response = await get('/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(health);
  });

  it('answers 503 with the health report while the status is failing', async () => {
    health = { status: 'failing', realities: { '0': [{ name: 'a check', passed: false, detail: 'why' }] } };

    const response = await get('/health');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(health);
  });

  it('serves the metrics of the registry', async () => {
    const response = await get('/metrics');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toContain('test_gauge 7');
  });

  it('answers 404 for any other path', async () => {
    expect((await get('/other')).status).toBe(404);
  });

  it('answers no request after it is stopped', async () => {
    await server.stop();

    await expect(get('/health')).rejects.toThrow();

    server = await startHttpServer({ port: 0, readHealth: () => health, metricsRegistry: new Registry() });
  });
});
