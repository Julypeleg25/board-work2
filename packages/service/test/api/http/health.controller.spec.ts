import { describe, expect, it } from 'vitest';
import { HealthController } from '../../../src/api/http/health.controller';
import type { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';

const createController = () => {
  const state = { isChangeMonitorReady: true };
  const serviceShutdownController = new AbortController();
  const controller = new HealthController(
    { getIsReady: () => state.isChangeMonitorReady } as unknown as DatabaseChangeMonitor,
    serviceShutdownController.signal,
  );

  return { controller, state, serviceShutdownController };
};

describe('HealthController', () => {
  describe('liveness', () => {
    it('is ok even when change monitoring is not ready', () => {
      const { controller, state } = createController();
      state.isChangeMonitorReady = false;

      expect(controller.checkLiveness()).toEqual({ status: 'ok' });
    });
  });

  describe('readiness', () => {
    it('is ok when change monitoring is ready', () => {
      const { controller } = createController();

      expect(controller.checkReadiness()).toEqual({ status: 'ok' });
    });

    it('fails until change monitoring is ready', () => {
      const { controller, state } = createController();
      state.isChangeMonitorReady = false;

      expect(() => controller.checkReadiness()).toThrow('Database change monitoring is not ready');
    });

    it('fails once shutdown has started, so no new traffic is routed here', () => {
      const { controller, serviceShutdownController } = createController();
      serviceShutdownController.abort();

      expect(() => controller.checkReadiness()).toThrow('Service is shutting down');
    });
  });
});
