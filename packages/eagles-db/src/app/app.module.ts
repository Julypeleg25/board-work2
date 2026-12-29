import { Module } from '@nestjs/common';
import { HealthController } from '../api/http/health.controller';
import { EAGLES_DB_CONFIG } from '../config/config.tokens';
import { loadEaglesDbConfig } from '../config/eagles-db-config';

@Module({
  controllers: [HealthController],
  providers: [{ provide: EAGLES_DB_CONFIG, useFactory: loadEaglesDbConfig }],
})
export class AppModule {}
