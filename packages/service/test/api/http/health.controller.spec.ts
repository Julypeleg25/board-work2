import { describe, expect, it } from 'vitest';
import { HealthController } from '../../../src/api/http/health.controller';
import type { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';
import type { DatabaseQueryFetcher } from '../../../src/database/database-query-fetcher/database-query-fetcher';

const createController = () => {
  const state = { isChangeMonitorReady: true, isReadDatabaseAvailable: true };
  const serviceShutdownController = new AbortController();
  const controller = new HealthController(
    { isReady: () => state.isChangeMonitorReady } as unknown as DatabaseChangeMonitor,
    { getIsReadDatabaseAvailable: () => state.isReadDatabaseAvailable } as unknown as DatabaseQueryFetcher,
    serviceShutdownController,
  );

  return { controller, state, serviceShutdownController };
};

describe('HealthController', () => {
  describe('liveness', () => {
    it('is ok even when the databases are unavailable', () => {
      const { controller, state } = createController();
      state.isChangeMonitorReady = false;
      state.isReadDatabaseAvailable = false;

      expect(controller.checkLiveness()).toEqual({ status: 'ok' });
    });
  });

  describe('readiness', () => {
    it('is ok when change monitoring is ready and the read database is available', () => {
      const { controller } = createController();

      expect(controller.checkReadiness()).toEqual({ status: 'ok' });
    });

    it('fails until change monitoring is ready', () => {
      const { controller, state } = createController();
      state.isChangeMonitorReady = false;

      expect(() => controller.checkReadiness()).toThrow('Database change monitoring is not ready');
    });

    it('fails until the read database is available', () => {
      const { controller, state } = createController();
      state.isReadDatabaseAvailable = false;

      expect(() => controller.checkReadiness()).toThrow('Read database is not available');
    });

    it('fails once shutdown has started, so no new traffic is routed here', () => {
      const { controller, serviceShutdownController } = createController();
      serviceShutdownController.abort();

      expect(() => controller.checkReadiness()).toThrow('Service is shutting down');
    });
  });
});
