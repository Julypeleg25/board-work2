import type { EagleEntity } from '@herd/contract';

export interface EagleEntitiesFetch {
  readonly entitiesById: ReadonlyMap<string, EagleEntity>;
  readonly currentEagleIds: ReadonlySet<string>;
}
