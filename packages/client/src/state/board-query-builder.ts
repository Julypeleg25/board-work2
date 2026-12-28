import type {
  BoardQuery,
  GroupOption,
  HerdEnvironment,
  EagleSelection,
  SortDirection,
  SortOption,
} from '@herd/models';

export const SELECTION_KINDS = [
  'wolfIds',
  'hawkIds',
  'foxIds',
  'owlIds',
  'boarIds',
  'presetIds',
  'eagleIds',
  'elephantIds',
] as const;
export type SelectionKind = (typeof SELECTION_KINDS)[number];

export interface BoardForm {
  herdEnvironment: HerdEnvironment;
  kind: SelectionKind;
  ids: string;
  groupBy: GroupOption | '';
  sort: SortOption;
  direction: SortDirection;
}

export const SELECTION_LABELS: Readonly<Record<SelectionKind, string>> = {
  wolfIds: 'Wolves',
  hawkIds: 'Hawks',
  foxIds: 'Foxes',
  owlIds: 'Owls',
  boarIds: 'Boars',
  presetIds: 'Connection data',
  eagleIds: 'Eagles',
  elephantIds: 'Elephants',
};

export const parseIds = (text: string): string[] => {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((id) => id.trim())
        .filter((id) => id.length > 0),
    ),
  ];
};

export const buildBoardQuery = (form: BoardForm): BoardQuery | null => {
  const ids = parseIds(form.ids);
  if (ids.length === 0) {
    return null;
  }
  const selection: EagleSelection = { [form.kind]: ids };
  return {
    herdEnvironment: form.herdEnvironment,
    selection,
    filters: {},
    groupBy: form.groupBy !== '' ? [form.groupBy] : [],
    sort: { field: form.sort, direction: form.direction },
  };
};

const MAX_BOARD_TITLE_IDS = 3;

export const boardLabel = (form: Pick<BoardForm, 'kind' | 'ids'>): string => {
  const ids = parseIds(form.ids);
  const shown =
    ids.slice(0, MAX_BOARD_TITLE_IDS).join(', ') +
    (ids.length > MAX_BOARD_TITLE_IDS ? ` +${ids.length - MAX_BOARD_TITLE_IDS}` : '');
  return `${SELECTION_LABELS[form.kind]}: ${shown}`;
};

export const withGroupBy = (query: BoardQuery, level: number, option: GroupOption | ''): BoardQuery => {
  const target = Math.min(level, query.groupBy.length);
  const levels = [...query.groupBy];
  if (option === '') {
    levels.splice(target);
  } else {
    const existing = levels.indexOf(option);
    if (existing >= 0) {
      levels.splice(existing, 1);
      levels.splice(Math.min(target, levels.length), 0, option);
    } else {
      levels.splice(target, 1, option);
    }
  }
  return { ...query, groupBy: levels };
};
