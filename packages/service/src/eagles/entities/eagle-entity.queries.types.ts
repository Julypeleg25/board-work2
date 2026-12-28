import type { EagleEntity } from '@herd/models';

export interface EagleEntityRow {
  readonly data: Omit<EagleEntity, 'version'>;
  readonly version: string;
}

export interface EagleVersionRow {
  readonly id: string;
  readonly version: string;
}
