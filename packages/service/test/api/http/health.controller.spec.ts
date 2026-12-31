import { describe, expect, it } from 'vitest';
import { HealthController } from '../../../src/api/http/health.controller';
import type { DatabaseChangeMonitor } from '../../../src/database/change-log/database-change-monitor';

const createController = (isChangePollingAvailable: boolean) =>
  new HealthController({
    getIsChangePollingAvailable: () => isChangePollingAvailable,
  } as unknown as DatabaseChangeMonitor);

describe('HealthController', () => {
  it('reports liveness even when change polling is not available', () => {
    expect(createController(false).getLiveness()).toEqual({ status: 'ok' });
  });

  it('is ready while change polling is available', () => {
    expect(createController(true).getReadiness()).toEqual({ status: 'ok' });
  });

  it('is not ready while change polling is not available, so no new clients are sent here', () => {
    expect(() => createController(false).getReadiness()).toThrow('Database change polling is not available');
  });
});
