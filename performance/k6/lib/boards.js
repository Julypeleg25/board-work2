// The boards a scenario opens. They are computed from the shape of the generated data
// (performance/data/generate-source-data.sql), so no list of boards has to be kept beside the data.
//
// With N eagles: a wolf holds about 50 eagles, a fox N / 200, an owl N / 20.
import { settings } from './settings.js';

const GROUPINGS = [['HUNT_STATUS'], ['FOX_NAME'], ['CLAN', 'HUNT_STATUS'], []];
const SORTS = [
  { field: 'EAGLE_ID', direction: 'ASC' },
  { field: 'GROVE_RANK', direction: 'DESC' },
  { field: 'LATEST_EVENT_AT', direction: 'DESC' },
];
const SELECTIONS = {
  small: (index) => ({ wolfIds: ['WOLF' + ((index % Math.max(settings.eagles / 50, 1)) + 1)] }),
  medium: (index) => ({ foxIds: ['FOX' + ((index % 200) + 1)] }),
  large: (index) => ({ owlIds: ['OWL' + ((index % 20) + 1)] }),
};
const SIZES = Object.keys(SELECTIONS);

/** Board number `index` of the catalog. Equal indexes give equal queries, which the service shares. */
export function boardQuery(index) {
  const boardIndex = index % settings.distinctBoards;
  const size = settings.boardSize === 'mixed' ? SIZES[boardIndex % SIZES.length] : settings.boardSize;
  const variant = Math.floor(boardIndex / (settings.boardSize === 'mixed' ? SIZES.length : 1));

  return {
    characterType: settings.characterType,
    selection: SELECTIONS[size](variant),
    filters: {},
    groupBy: GROUPINGS[boardIndex % GROUPINGS.length],
    sort: SORTS[boardIndex % SORTS.length],
  };
}

/** The board of one wolf, grouped so that a change of an eagle's huntStatus changes the result. */
export function wolfBoardQuery(wolfNumber) {
  return {
    characterType: settings.characterType,
    selection: { wolfIds: ['WOLF' + wolfNumber] },
    filters: {},
    groupBy: ['HUNT_STATUS'],
    sort: SORTS[0],
  };
}

/** The board of one owl: the largest selection of the catalog. */
export function owlBoardQuery(owlNumber) {
  return {
    characterType: settings.characterType,
    selection: { owlIds: ['OWL' + owlNumber] },
    filters: {},
    groupBy: ['HUNT_STATUS'],
    sort: SORTS[0],
  };
}
