import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_PROVIDERS } from './database.providers';
import { DATABASE_READ_POOL, DATABASE_CHANGE_MONITOR_POOL, DATABASE_WRITE_POOL } from './database.tokens';
import { SERVICE_SHUTDOWN_CONTROLLER, SERVICE_SHUTDOWN_SIGNAL } from './eagles.tokens';

@Module({
  providers: DATABASE_PROVIDERS,
  exports: [
    DATABASE_READ_POOL,
    DATABASE_CHANGE_MONITOR_POOL,
    DATABASE_WRITE_POOL,
    SERVICE_SHUTDOWN_CONTROLLER,
    SERVICE_SHUTDOWN_SIGNAL,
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

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([
      this.readDatabasePool.destroy(),
      this.changeMonitorDatabasePool.destroy(),
      this.writeDatabasePool.destroy(),
    ]);
  }
}
