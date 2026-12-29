import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Reality } from '../../config/eagles-db-config.types';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS } from '../database.tokens';
import { startBoardMaintenance } from './board-maintenance-timer';
import type { BoardQueueState, StopBoardMaintenance } from './board-maintenance-timer.types';

@Injectable()
export class BoardMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BoardMaintenance.name);
  private readonly queueStates = new Map<Reality, BoardQueueState>();
  private stopTimers: StopBoardMaintenance[] = [];

  constructor(@Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[]) {}

  onApplicationBootstrap(): void {
    this.stopTimers = this.databasePools.map(({ reality, pool }) =>
      startBoardMaintenance(
        pool,
        (message, error) =>
          this.logger.error({ message, reality }, error instanceof Error ? error.stack : String(error)),
        (queueState) => this.queueStates.set(reality, queueState),
      ),
    );
  }

  onApplicationShutdown(): void {
    for (const stopTimer of this.stopTimers) stopTimer();
    this.stopTimers = [];
  }

  getQueueState(reality: Reality): BoardQueueState | undefined {
    return this.queueStates.get(reality);
  }
}
