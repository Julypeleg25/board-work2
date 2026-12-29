import type { DatabaseConfig } from '../config/service-config.types';

export interface DatabasePoolConfig extends DatabaseConfig {
  readonly applicationName: string;
}
