import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { ServiceConfig } from '../src/config/service-config';
import type { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import type { DatabaseUpdateTracker } from '../src/database/change-log/database-update-tracker';
import { HealthController } from '../src/api/http/health.controller';
import type { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';

describe('HealthController liveness', () => {
  it('fails after a database source change so the Kubernetes liveness probe restarts the pod', () => {
    let restartRequired = false;
    const databaseUpdates = {
      get restartRequired() {
        return restartRequired;
      },
    } as DatabaseUpdateTracker;
    const health = new HealthController(
      databaseUpdates,
      {} as BoardDataUpdater,
      {} as DatabaseReadAdmission,
      {} as ServiceConfig,
    );

    expect(health.liveness()).toEqual({ status: 'ok' });
    restartRequired = true;
    expect(() => health.liveness()).toThrow(ServiceUnavailableException);
  });
});
