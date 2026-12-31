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
  missingSourceIndexesMetric,
  missingSourceTriggersMetric,
} from '../../common/metrics/metrics';
import type { Reality } from '../../config/board-db-config.types';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS } from '../database.tokens';
import {
  MISSING_SOURCE_OBJECTS_STATEMENT,
  SOURCE_TABLES_REPORT_INTERVAL_MS,
  SOURCE_TABLES_REPORT_NAME,
} from './source-tables-report.constants';
import type { MissingSourceObjects } from './source-tables-report.types';

@Injectable()
export class SourceTablesReport implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SourceTablesReport.name);
  private readonly nextRunTimers = new Map<Reality, ReturnType<typeof setTimeout>>();
  private isRunning = false;

  constructor(@Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[]) {}

  onApplicationBootstrap(): void {
    this.isRunning = true;

    for (const { reality, pool } of this.databasePools) {
      jobFailureCountMetric.inc({ reality, job: SOURCE_TABLES_REPORT_NAME }, 0);

      void this.reportMissingSourceObjects(reality, pool);
    }
  }

  onApplicationShutdown(): void {
    this.isRunning = false;
    for (const timer of this.nextRunTimers.values()) clearTimeout(timer);
    this.nextRunTimers.clear();
  }

  private async reportMissingSourceObjects(reality: Reality, pool: Knex): Promise<void> {
    try {
      const result = await pool.raw<{ rows: MissingSourceObjects[] }>(MISSING_SOURCE_OBJECTS_STATEMENT);
      const missingSourceObjects = result.rows[0];

      missingSourceTriggersMetric.set({ reality }, missingSourceObjects.missingTriggers);
      missingSourceIndexesMetric.set({ reality }, missingSourceObjects.missingIndexes);

      if (missingSourceObjects.missingTriggers > 0 || missingSourceObjects.missingIndexes > 0) {
        this.logger.error({
          message: 'Board triggers or indexes are missing on the source tables',
          reality,
          ...missingSourceObjects,
        });
      }
    } catch (error) {
      if (!this.isRunning) return;

      jobFailureCountMetric.inc({ reality, job: SOURCE_TABLES_REPORT_NAME });
      this.logger.error({
        message: 'Board job failed',
        job: SOURCE_TABLES_REPORT_NAME,
        reality,
        error: getErrorInfo(error),
      });
    }

    if (!this.isRunning) return;

    this.nextRunTimers.set(
      reality,
      setTimeout(() => void this.reportMissingSourceObjects(reality, pool), SOURCE_TABLES_REPORT_INTERVAL_MS),
    );
  }
}
