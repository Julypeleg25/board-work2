// The boards a scenario opens. They are computed from the shape of the generated data
// (performance/data/generate-source-data.sql), so no list of boards has to be kept beside the data.
//
// With N eagles: a wolf holds about 50 eagles, a fox N / 200, an owl N / 20. A filter keeps a part of them.
import { settings } from './settings.js';

const GROUPINGS = [['HUNT_STATUS'], ['FOX_NAME'], ['CLAN', 'HUNT_STATUS'], []];
const SORTS = [
  { field: 'EAGLE_ID', direction: 'ASC' },
  { field: 'GROVE_RANK', direction: 'DESC' },
  { field: 'LATEST_EVENT_AT', direction: 'DESC' },
];
// One entry for each kind of condition the board SQL has: none, a list of values with a missing value, a
// both-values list, a text search, a range of times, an area, the time-critical gate, conditions on the moose,
// a policy with an approval, and a list of hornets. The generated data repeats in fixed steps, so a filter keeps
// many eagles of one selection and none of another.
const FILTERS = [
  {},
  { huntStatus: ['FULL', null] },
  { clan: ['meadow', 'ridge'], isGrazingOptions: [false] },
  { mooseCodes: ['A'] },
  { latestEventAt: ['2026-11-05T00:00:00.000000Z', '2026-12-20T00:00:00.000000Z'] },
  {
    polygons: [
      [
        { x: 34.2, y: 31.2 },
        { x: 35.6, y: 31.2 },
        { x: 35.6, y: 32.8 },
        { x: 34.2, y: 32.8 },
      ],
    ],
  },
  { isTimeCritical: true, huntStatus: ['NOT'] },
  { onlyExistingSites: true, hasPartner: [true] },
  { tetherStatus: ['TIED'], approvalA: ['ok', null], policy: true },
  { hornet: ['HORNET1', 'HORNET2', 'HORNET3', 'HORNET4', 'HORNET5', 'HORNET6'] },
];
const SELECTIONS = {
  small: (index) => ({ wolfIds: ['WOLF' + ((index % Math.max(settings.eagles / 50, 1)) + 1)] }),
  medium: (index) => ({ foxIds: ['FOX' + ((index % 200) + 1)] }),
  large: (index) => ({ owlIds: ['OWL' + ((index % 20) + 1)] }),
};
const SIZES = Object.keys(SELECTIONS);

/**
 * A board of the given selection. `shapeIndex` chooses its grouping, sort and filters: equal indexes give equal
 * queries, and the next index changes all three, as a user who changes the board does.
 */
export function boardQueryOfSelection(selection, shapeIndex) {
  return {
    characterType: settings.characterType,
    selection,
    filters: settings.boardFilters === 'none' ? {} : FILTERS[shapeIndex % FILTERS.length],
    groupBy: GROUPINGS[shapeIndex % GROUPINGS.length],
    sort: SORTS[shapeIndex % SORTS.length],
  };
}

/** Board number `index` of the catalog. Equal indexes give equal queries, which the service shares. */
export function boardQuery(index) {
  const boardIndex = index % settings.distinctBoards;
  const size = settings.boardSize === 'mixed' ? SIZES[boardIndex % SIZES.length] : settings.boardSize;
  const variant = Math.floor(boardIndex / (settings.boardSize === 'mixed' ? SIZES.length : 1));

  return boardQueryOfSelection(SELECTIONS[size](variant), boardIndex);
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

/** The board of one fox as a plain list of rows, in the order of the eagle ids. */
export function foxRowsBoardQuery(foxNumber) {
  return {
    characterType: settings.characterType,
    selection: { foxIds: ['FOX' + foxNumber] },
    filters: {},
    groupBy: [],
    sort: SORTS[0],
  };
}
