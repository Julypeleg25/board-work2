import type { EagleEntity } from '@herd/models';

export interface EagleCodeSearch {
  readonly eagleIds: readonly string[];
  readonly text: string;
}

export interface EagleEntitiesFetch {
  readonly entitiesById: ReadonlyMap<string, EagleEntity>;
  readonly currentEagleIds: ReadonlySet<string>;
}
