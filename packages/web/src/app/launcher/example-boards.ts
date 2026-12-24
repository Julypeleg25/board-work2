import { type BoardForm } from '@herd/client';
import { GroupOption, SortOption } from '@herd/contract';

export interface ExampleBoard {
  readonly name: string;
  readonly hint: string;
  readonly form: BoardForm;
}

const example = (
  name: string,
  hint: string,
  kind: BoardForm['kind'],
  ids: string,
  groupBy: BoardForm['groupBy'] = '',
  sort: SortOption = SortOption.EAGLE_ID,
  direction: BoardForm['direction'] = 'ASC',
): ExampleBoard => ({ name, hint, form: { herdEnvironment: 'LOCAL', kind, ids, groupBy, sort, direction } });

export const EXAMPLE_BOARDS: readonly ExampleBoard[] = [
  example('Den 1', '500 eagles', 'foxIds', '3101'),
  example('Den 2', '500 eagles', 'foxIds', '3102'),
  example('Den 3 by clan', '500 eagles in 5 clans', 'foxIds', '3103', GroupOption.CLAN),
  example('Den 4 by hunt status', '500 eagles', 'foxIds', '3104', GroupOption.HUNT_STATUS),
  example('Dens 5 to 8', '2,000 eagles by den', 'foxIds', '3105, 3106, 3107, 3108', GroupOption.FOX_NAME),
  example('Den 9, newest first', '500 eagles', 'foxIds', '3109', '', SortOption.LATEST_EVENT_AT, 'DESC'),
  example('Den 10 by trail step', '500 eagles', 'foxIds', '3110', GroupOption.TRAIL_STEP),
  example('Pack 1', '400 eagles', 'wolfIds', '7101'),
  example('Pack 2 by otter', '400 eagles', 'wolfIds', '7102', GroupOption.OTTER_NAME),
  example('Pack 3 by meadow', '400 eagles', 'wolfIds', '7103', GroupOption.MOOSE_MEADOW),
  example('Packs 4 to 6', '1,200 eagles by pack', 'wolfIds', '7104, 7105, 7106', GroupOption.WOLF),
  example('Starter pack', '2 eagles', 'wolfIds', '701'),
];
