import type { EagleEntity } from '@herd/contract';

/** One settled eaglesByIds request. IDs invalidated while it ran are absent from `currentEagleIds`. */
export interface EagleEntitiesFetch {
  readonly entitiesById: ReadonlyMap<string, EagleEntity>;
  readonly currentEagleIds: ReadonlySet<string>;
}
