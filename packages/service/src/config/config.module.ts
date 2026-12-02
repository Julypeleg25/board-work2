import { type DynamicModule, Global, Module } from '@nestjs/common';
import { SERVICE_CONFIG } from './config.tokens';
import type { ServiceConfig } from './service-config.types';

@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: ServiceConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: SERVICE_CONFIG, useValue: config }],
      exports: [SERVICE_CONFIG],
    };
  }
}
