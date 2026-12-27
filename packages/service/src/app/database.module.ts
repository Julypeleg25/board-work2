import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_PROVIDERS } from './database.providers';
import { DATABASE_READ_POOL, DATABASE_CHANGE_MONITOR_POOL } from '../database/database.tokens';
import { ShutdownModule } from './shutdown.module';

@Module({
  imports: [ShutdownModule],
  providers: DATABASE_PROVIDERS,
  exports: [DATABASE_READ_POOL, DATABASE_CHANGE_MONITOR_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE_READ_POOL)
    private readonly readDatabasePool: Knex,

    @Inject(DATABASE_CHANGE_MONITOR_POOL)
    private readonly changeMonitorDatabasePool: Knex,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.readDatabasePool.destroy(), this.changeMonitorDatabasePool.destroy()]);
  }
}
