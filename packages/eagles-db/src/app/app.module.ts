import { Module } from '@nestjs/common';
import { HealthController } from '../api/http/health.controller';
import { MetricsController } from '../api/http/metrics.controller';
import { DatabaseModule } from './database.module';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController, MetricsController],
})
export class AppModule {}
