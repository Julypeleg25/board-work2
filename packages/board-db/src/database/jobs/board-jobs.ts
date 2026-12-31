import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  jobFailureCountMetric,
  syncQueueFailedRowsMetric,
  syncQueueOldestWaitingSecondsMetric,
  syncQueueRowsMetric,
} from '../../common/metrics/metrics';
import { BOARD_DB_CONFIG } from '../../config/config.tokens';
import type { BoardDbConfig, Reality } from '../../config/board-db-config.types';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS } from '../database.tokens';
import { SYNC_QUEUE_STATE_STATEMENT } from './board-jobs.constants';
import type { BoardJob, JobRunResult, SyncQueueState } from './board-jobs.types';
import { createBoardJobs } from './create-board-jobs';

@Injectable()
export class BoardJobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BoardJobs.name);
  private readonly nextRunTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private isRunning = false;

  constructor(
    @Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[],
    @Inject(BOARD_DB_CONFIG) private readonly config: BoardDbConfig,
  ) {}

  onApplicationBootstrap(): void {
    const jobs = createBoardJobs(this.config);

    this.isRunning = true;

    for (const { reality, pool } of this.databasePools) {
      for (const job of jobs) {
        jobFailureCountMetric.inc({ reality, job: job.name }, 0);

        void this.runJob(reality, pool, job);
      }
    }

    this.logger.log({
      message: 'Board jobs are started',
      realities: this.databasePools.map(({ reality }) => reality),
    });
  }

  onApplicationShutdown(): void {
    if (!this.isRunning) return;

    this.isRunning = false;
    for (const timer of this.nextRunTimers.values()) clearTimeout(timer);
    this.nextRunTimers.clear();

    this.logger.log({ message: 'Board jobs are stopped' });
  }

  private async runJob(reality: Reality, pool: Knex, job: BoardJob): Promise<void> {
    try {
      let handledRows: number;

      do {
        const result = await pool.raw<{ rows: JobRunResult[] }>(job.statement, job.parameters);

        handledRows = result.rows[0].handledRows;

        if (job.isSyncQueueStateRecorded) await this.recordSyncQueueState(reality, pool);
      } while (handledRows >= job.parameters.maxRows && this.isRunning);
    } catch (error) {
      if (!this.isRunning) return;

      jobFailureCountMetric.inc({ reality, job: job.name });
      this.logger.error({ message: 'Board job failed', job: job.name, reality, error: getErrorInfo(error) });
    }

    if (!this.isRunning) return;

    this.nextRunTimers.set(
      `${reality} ${job.name}`,
      setTimeout(() => void this.runJob(reality, pool, job), job.intervalMs),
    );
  }

  private async recordSyncQueueState(reality: Reality, pool: Knex): Promise<void> {
    const result = await pool.raw<{ rows: SyncQueueState[] }>(SYNC_QUEUE_STATE_STATEMENT);
    const syncQueueState = result.rows[0];

    syncQueueRowsMetric.set({ reality }, syncQueueState.queuedRows);
    syncQueueFailedRowsMetric.set({ reality }, syncQueueState.failedRows);
    syncQueueOldestWaitingSecondsMetric.set({ reality }, syncQueueState.oldestWaitingSeconds ?? 0);
  }
}
