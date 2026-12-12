import type { EagleEntity } from '@herd/contract';

export interface EagleEntityRow {
  readonly data: Omit<EagleEntity, 'version'>;
  readonly version: string;
}

export interface EagleVersionRow {
  readonly id: string;
  readonly version: string;
}
