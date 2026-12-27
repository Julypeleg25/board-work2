import { Module } from '@nestjs/common';
import { BoardResolver } from '../api/graphql/board.resolver';
import { EagleLookupResolver } from '../api/graphql/eagle-lookup.resolver';
import { EagleEntityResolver } from '../api/graphql/eagle-entity.resolver';
import { FilterOptionsResolver } from '../api/graphql/filter-options.resolver';
import { HealthController } from '../api/http/health.controller';
import { MetricsController } from '../api/http/metrics.controller';
import { DatabaseModule } from './database.module';
import { EaglesLifecycle } from './eagles.lifecycle';
import { EAGLES_PROVIDERS } from './eagles.providers';
import { ShutdownModule } from './shutdown.module';

@Module({
  imports: [DatabaseModule, ShutdownModule],
  controllers: [HealthController, MetricsController],
  providers: [
    ...EAGLES_PROVIDERS,
    EaglesLifecycle,
    BoardResolver,
    FilterOptionsResolver,
    EagleEntityResolver,
    EagleLookupResolver,
  ],
})
export class EaglesModule {}
