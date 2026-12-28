import type { EagleEntity } from '@herd/models';

export interface EagleEntitiesFetch {
  readonly entitiesById: ReadonlyMap<string, EagleEntity>;
  readonly currentEagleIds: ReadonlySet<string>;
}
