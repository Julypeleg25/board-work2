// The boards the simulated clients open. Both systems get the identical sequence: the choice depends only on the
// client number, the board number and the scenario settings (seeded, no Math.random).

const GROUP_OPTIONS = [
  'TRAIL_STEP',
  'GROVE_RANK_FILTER',
  'TANGLE',
  'TANGLE_REASON',
  'CLAN',
  'TETHER_STATUS',
  'CHOSEN_WOLVES_STATUS',
  'HORNET',
  'FANG',
  'OWL_CALL',
  'FOX_NAME',
  'MOOSE_MEADOW',
  'OTTER_NAME',
  'BITE_CAUSE',
  'HUNT_STATUS',
  'HAWK',
  'ELEPHANT_IDS',
  'BOAR',
  'WOLF',
];
const SORTS = ['TRAIL_STEP', 'GROVE_RANK', 'MOOSE_CODE', 'RESERVE_RANK', 'LATEST_EVENT_AT'];
// The board lab's loadgen filter mix, plus a moose-side and a membership-free one.
const FILTERS = [
  { huntStatus: ['NOT', 'ACTIVE'] },
  { fang: ['F1', 'F2', 'F3', 'F4'] },
  { groveRankOptions: [1, 2, 3, 4, 5] },
  { clan: ['meadow', 'ambush'] },
  { isPrevented: ['BLOCKED', 'EMPTY'] },
  { policy: false },
];
const SELECTION_KEYS = [
  'foxIds',
  'owlIds',
  'boarIds',
  'presetIds',
  'wolfIds',
  'hawkIds',
  'eagleIds',
  'elephantIds',
];

/** Small deterministic PRNG (mulberry32). */
function rng(seed) {
  let randomState = seed >>> 0;
  return () => {
    randomState = (randomState + 0x6d2b79f5) >>> 0;
    let randomBits = randomState;
    randomBits = Math.imul(randomBits ^ (randomBits >>> 15), randomBits | 1);
    randomBits ^= randomBits + Math.imul(randomBits ^ (randomBits >>> 7), randomBits | 61);
    return ((randomBits ^ (randomBits >>> 14)) >>> 0) / 4294967296;
  };
}

function selectionOf(input) {
  const selection = {};
  for (const key of SELECTION_KEYS) if (input[key] && input[key].length) selection[key] = input[key];
  return selection;
}

/**
 * Builds the board pool for a scenario.
 * catalog: load (332 boards of 5k–60k eagles) | golden (15 reference boards) | small | medium | large (load boards
 * by size) | overlap (20 load boards, so many clients open the same boards) | mix (load + golden)
 */
export function buildPool(load, golden, catalog) {
  const loadBoards = load.boards.map((boardDefinition) => ({
    key: boardDefinition.key,
    size: boardDefinition.size,
    selection: selectionOf(boardDefinition.input),
  }));
  const goldenBoards = golden.boards.map((boardDefinition) => ({
    key: boardDefinition.key,
    size: boardDefinition.expectedRows,
    selection: selectionOf(boardDefinition.input),
  }));
  switch (catalog) {
    case 'golden':
      return goldenBoards;
    case 'small':
      return loadBoards.filter((boardDefinition) => boardDefinition.size < 15000);
    case 'medium':
      return loadBoards.filter(
        (boardDefinition) => boardDefinition.size >= 15000 && boardDefinition.size < 30000,
      );
    case 'large':
      return loadBoards.filter((boardDefinition) => boardDefinition.size >= 30000);
    case 'overlap':
      return loadBoards.slice(0, 20);
    case 'mix':
      return loadBoards.concat(goldenBoards);
    default:
      return loadBoards;
  }
}

/**
 * The board a client opens: a pool entry plus grouping, sort and filters drawn per settings.
 * grouping: none | one | two | mix (45% none, 40% one, 15% two); sort: default | mix (50% default);
 * filters: none | mix (25% one of FILTERS).
 */
export function boardSpec(pool, virtualUser, index, settings) {
  const random = rng(virtualUser * 7919 + index * 104729 + settings.seed);
  const base = pool[Math.floor(random() * pool.length)];
  const pickGroup = () => GROUP_OPTIONS[Math.floor(random() * GROUP_OPTIONS.length)];
  let groupBy = [];
  const groupingMode = settings.grouping;
  const roll = random();
  if (groupingMode === 'one' || (groupingMode === 'mix' && roll >= 0.45 && roll < 0.85))
    groupBy = [pickGroup()];
  else if (groupingMode === 'two' || (groupingMode === 'mix' && roll >= 0.85)) {
    const first = pickGroup();
    let second = pickGroup();
    if (second === first) second = GROUP_OPTIONS[(GROUP_OPTIONS.indexOf(first) + 1) % GROUP_OPTIONS.length];
    groupBy = [first, second];
  }
  let sort = null;
  if (settings.sort === 'mix' && random() >= 0.5) {
    sort = { field: SORTS[Math.floor(random() * SORTS.length)], direction: random() < 0.5 ? 'ASC' : 'DESC' };
  }
  let filters = {};
  if (settings.filters === 'mix' && random() < 0.25) filters = FILTERS[Math.floor(random() * FILTERS.length)];
  return {
    key: base.key,
    size: base.size,
    selection: base.selection,
    groupBy,
    sort,
    filters,
    limit: settings.limit,
  };
}
