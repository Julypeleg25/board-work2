import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_PROVIDERS } from './database.providers';
import {
  DATABASE_READ_POOL,
  DATABASE_CHANGE_MONITOR_POOL,
  DATABASE_WRITE_POOL,
  DATABASE_WRITE_SHUTDOWN_CONTROLLER,
} from './database.tokens';

@Module({
  providers: DATABASE_PROVIDERS,
  exports: [
    DATABASE_READ_POOL,
    DATABASE_CHANGE_MONITOR_POOL,
    DATABASE_WRITE_POOL,
    DATABASE_WRITE_SHUTDOWN_CONTROLLER,
  ],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE_READ_POOL)
    private readonly readDatabasePool: Knex,

    @Inject(DATABASE_CHANGE_MONITOR_POOL)
    private readonly changeMonitorDatabasePool: Knex,

    @Inject(DATABASE_WRITE_POOL)
    private readonly writeDatabasePool: Knex,
  ) {}

  /** Destroy the database pools after the service lifecycle has stopped their consumers. */
  async onApplicationShutdown(): Promise<void> {
    const poolShutdownResults = await Promise.allSettled([
      this.readDatabasePool.destroy(),
      this.changeMonitorDatabasePool.destroy(),
      this.writeDatabasePool.destroy(),
    ]);

    const failedPoolShutdown = poolShutdownResults.find((result) => result.status === 'rejected');

    if (failedPoolShutdown) {
      throw failedPoolShutdown.reason;
    }
  }
}
