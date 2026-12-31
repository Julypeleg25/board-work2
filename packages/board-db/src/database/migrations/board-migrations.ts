import { type MigrationConfig, setMigrationStates, type TransactionSettings } from '@herd/sql-migrations';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Knex } from 'knex';
import { BOARD_DB_CONFIG } from '../../config/config.tokens';
import type { BoardDbConfig, Reality } from '../../config/board-db-config.types';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database.tokens';
import {
  BOARD_MIGRATIONS_LOCATION,
  BOARD_RESTORE_STATEMENT,
  EAGLES_PER_BUILD_CHUNK_SETTING,
  LOCK_TIMEOUT_SETTING,
} from './board-migrations.constants';
import type { BoardRestoreResult, BoardStartResult } from './board-migrations.types';

@Injectable()
export class BoardMigrations implements OnModuleInit {
  private readonly logger = new Logger(BoardMigrations.name);

  constructor(
    @Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[],
    @Inject(MIGRATIONS_CONFIG) private readonly migrationsConfig: readonly MigrationConfig[],
    @Inject(BOARD_DB_CONFIG) private readonly config: BoardDbConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    const transactionSettings: TransactionSettings = {
      [LOCK_TIMEOUT_SETTING]: `${this.config.migrationLockTimeoutMs}ms`,
      [EAGLES_PER_BUILD_CHUNK_SETTING]: `${this.config.eaglesPerBuildChunk}`,
    };

    for (const { reality, pool } of this.databasePools) {
      const { changedMigrations, isBoardRestored } = await this.migrateAndRestoreBoard(
        reality,
        pool,
        transactionSettings,
      );

      this.logger.log({
        message: 'Board migrations are in their configured states',
        reality,
        ...changedMigrations,
      });

      if (isBoardRestored) this.logger.log({ message: 'Board is restored on the source tables', reality });
    }
  }

  // One transaction: when the restore fails, the migrations of this start are not applied either. Triggers that a
  // migration just created never stay on source tables the board could not be rebuilt from.
  private migrateAndRestoreBoard(
    reality: Reality,
    pool: Knex,
    transactionSettings: TransactionSettings,
  ): Promise<BoardStartResult> {
    return pool.transaction(async (transaction) => {
      const changedMigrations = await setMigrationStates(
        transaction,
        BOARD_MIGRATIONS_LOCATION,
        this.migrationsConfig,
        transactionSettings,
      ).catch((error: Error) => {
        throw new Error(`Board migrations failed for reality ${reality}: ${error.message}`, {
          cause: error,
        });
      });

      if (!this.migrationsConfig.every(({ state }) => state === 'up')) {
        return { changedMigrations, isBoardRestored: false };
      }

      const result = await transaction
        .raw<{ rows: BoardRestoreResult[] }>(BOARD_RESTORE_STATEMENT, {
          eaglesPerBuildChunk: this.config.eaglesPerBuildChunk,
        })
        .catch((error: Error) => {
          throw new Error(
            `Board restore on the source tables failed for reality ${reality}: ${error.message}`,
            { cause: error },
          );
        });

      return { changedMigrations, isBoardRestored: result.rows[0].isBoardRestored };
    });
  }
}
