import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app/app.module';
import { metricsRegistry } from '../../src/common/metrics/metrics.registry';
import { createTestPool, loadSeededSource, TEST_DATABASE_URL } from '../fixtures/source-database';

let pool: Knex;
let app: NestFastifyApplication | undefined;

const startApp = async (): Promise<NestFastifyApplication> => {
  app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    logger: false,
    abortOnError: false,
  });

  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return app;
};

describe('AppModule', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(async () => {
    await loadSeededSource(pool);
    metricsRegistry.resetMetrics();
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_OPR', TEST_DATABASE_URL);
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_DRL', undefined);
    vi.stubEnv('HERD_BOARD_DB_PRIMARY_URL_SIM', undefined);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    app = undefined;
  });

  it('migrates the database when it starts, then answers the liveness and readiness requests', async () => {
    const startedApp = await startApp();

    expect(
      (await pool.raw('SELECT count(*)::int AS value FROM public.board_db_migrations')).rows[0].value,
    ).toBe(13);

    for (const url of ['/liveness', '/readiness']) {
      const response = await startedApp.inject({ method: 'GET', url });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    }
  });

  it('syncs a queued eagle after it starts', async () => {
    await startApp();
    await pool.raw(`INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason) VALUES ('101', 'test')`);

    await vi.waitFor(
      async () =>
        expect(
          (await pool.raw('SELECT count(*)::int AS value FROM board.eagle_sync_queue')).rows[0].value,
        ).toBe(0),
      { timeout: 3_000 },
    );
  });

  it('answers the metrics request with the state of the queue', async () => {
    const startedApp = await startApp();

    await vi.waitFor(async () => {
      const response = await startedApp.inject({ method: 'GET', url: '/metrics' });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('board_db_sync_queue_rows{reality="opr"} 0');
      expect(response.body).toContain('board_db_job_failures_total{reality="opr",job="sync queue drain"} 0');
    });
  });

  it('does not start when the migrations fail', async () => {
    await pool.raw('CREATE SCHEMA board');

    await expect(startApp()).rejects.toThrow('Board migrations failed for reality opr');
  });
});
