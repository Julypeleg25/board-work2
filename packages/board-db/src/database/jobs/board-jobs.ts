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
import {
  CHANGE_LOG_CLEANUP_INTERVAL_MS,
  CHANGE_LOG_CLEANUP_JOB_NAME,
  CHANGE_LOG_CLEANUP_MAX_ROWS,
  QUEUE_STATE_STATEMENT,
  SYNC_QUEUE_DRAIN_JOB,
} from './board-jobs.constants';
import type { BoardJob, JobRunResult, QueueState } from './board-jobs.types';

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
    const jobs = [SYNC_QUEUE_DRAIN_JOB, this.getChangeLogCleanupJob()];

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

  private getChangeLogCleanupJob(): BoardJob {
    return {
      name: CHANGE_LOG_CLEANUP_JOB_NAME,
      statement: `SELECT board.delete_expired_change_log_rows(?, make_interval(hours => ${this.config.changeLogRetentionHours})) AS handled_rows`,
      maxRows: CHANGE_LOG_CLEANUP_MAX_ROWS,
      intervalMs: CHANGE_LOG_CLEANUP_INTERVAL_MS,
      isQueueStateReported: false,
    };
  }

  private async runJob(reality: Reality, pool: Knex, job: BoardJob): Promise<void> {
    try {
      let handledRows = job.maxRows;

      while (handledRows >= job.maxRows && this.isRunning) {
        const result = await pool.raw<{ rows: JobRunResult[] }>(job.statement, [job.maxRows]);

        handledRows = Number(result.rows[0].handled_rows);

        if (job.isQueueStateReported) await this.recordQueueState(reality, pool);
      }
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

  private async recordQueueState(reality: Reality, pool: Knex): Promise<void> {
    const result = await pool.raw<{ rows: QueueState[] }>(QUEUE_STATE_STATEMENT);
    const queueState = result.rows[0];

    syncQueueRowsMetric.set({ reality }, queueState.queued_rows);
    syncQueueFailedRowsMetric.set({ reality }, queueState.failed_rows);
    syncQueueOldestWaitingSecondsMetric.set({ reality }, queueState.oldest_waiting_seconds ?? 0);
  }
}
