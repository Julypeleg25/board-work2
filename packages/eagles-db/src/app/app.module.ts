import { Module } from '@nestjs/common';
import { HealthController } from '../api/http/health.controller';
import { DatabaseModule } from './database.module';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController],
})
export class AppModule {}
