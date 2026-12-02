import { GroupOption, HerdEnvironment, SortOption } from '@herd/contract';

export const GROUP_OPTIONS: readonly GroupOption[] = Object.values(GroupOption);
export const SORT_OPTIONS: readonly SortOption[] = Object.values(SortOption);
export const HERD_ENVIRONMENTS: readonly HerdEnvironment[] = Object.values(HerdEnvironment);

export const GROUP_OPTION_LABELS: Readonly<Record<GroupOption, string>> = {
  TRAIL_STEP: 'Trail step',
  GROVE_RANK_FILTER: 'Grove rank',
  TANGLE: 'Tangle',
  TANGLE_REASON: 'Tangle reason',
  CLAN: 'Clan',
  TETHER_STATUS: 'Tether status',
  CHOSEN_WOLVES_STATUS: 'Chosen wolves status',
  HORNET: 'Hornet',
  FANG: 'Fang',
  OWL_CALL: 'Owl call',
  FOX_NAME: 'Fox name',
  MOOSE_MEADOW: 'Moose meadow',
  OTTER_NAME: 'Otter name',
  BITE_CAUSE: 'Bite cause',
  HUNT_STATUS: 'Hunt status',
  HAWK: 'Hawk',
  ELEPHANT_IDS: 'Elephants',
  BOAR: 'Boar',
  WOLF: 'Wolf',
};

export const SORT_OPTION_LABELS: Readonly<Record<SortOption, string>> = {
  EAGLE_ID: 'Eagle ID',
  TRAIL_STEP: 'Trail step',
  GROVE_RANK: 'Grove rank',
  MOOSE_CODE: 'Moose code',
  RESERVE_RANK: 'Reserve rank',
  LATEST_EVENT_AT: 'Latest event time',
};
