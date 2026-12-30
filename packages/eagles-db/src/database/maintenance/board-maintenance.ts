import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  maintenanceFailureCountMetric,
  syncQueueFailedRowsMetric,
  syncQueueOldestWaitingSecondsMetric,
  syncQueueRowsMetric,
} from '../../common/metrics/metrics';
import { EAGLES_DB_CONFIG } from '../../config/config.tokens';
import type { EaglesDbConfig } from '../../config/eagles-db-config.types';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS } from '../database.tokens';
import { startBoardMaintenance } from './board-maintenance-timer';
import type { StopBoardMaintenance } from './board-maintenance-timer.types';

@Injectable()
export class BoardMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BoardMaintenance.name);
  private stopTimers: StopBoardMaintenance[] = [];
  private isStopped = false;

  constructor(
    @Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[],
    @Inject(EAGLES_DB_CONFIG) private readonly config: EaglesDbConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.stopTimers = this.databasePools.map(({ reality, pool }) => {
      maintenanceFailureCountMetric.inc({ reality }, 0);

      return startBoardMaintenance(
        pool,
        this.config.changeLogRetentionHours,
        (message, error) => {
          if (this.isStopped) return;

          maintenanceFailureCountMetric.inc({ reality });
          this.logger.error({ message, reality, error: getErrorInfo(error) });
        },
        ({ queuedRows, failedRows, oldestWaitingSeconds }) => {
          syncQueueRowsMetric.set({ reality }, queuedRows);
          syncQueueFailedRowsMetric.set({ reality }, failedRows);
          syncQueueOldestWaitingSecondsMetric.set({ reality }, oldestWaitingSeconds ?? 0);
        },
      );
    });

    this.logger.log({
      message: 'Board maintenance is started',
      realities: this.databasePools.map(({ reality }) => reality),
    });
  }

  onApplicationShutdown(): void {
    if (!this.stopTimers.length) return;

    this.isStopped = true;
    for (const stopTimer of this.stopTimers) stopTimer();
    this.stopTimers = [];

    this.logger.log({ message: 'Board maintenance is stopped' });
  }
}
