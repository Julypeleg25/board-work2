import {
  CharacterType,
  GroupOption,
  SortDirection,
  SortOption,
  type BoardGroup,
  type BoardQueryInput,
  type BoardResult,
  type EagleEntity,
} from '@herd/models';

export const createBoardQuery = (overrides: Partial<BoardQueryInput> = {}): BoardQueryInput => ({
  characterType: CharacterType.OPERATIONAL,
  selection: { foxIds: ['fox-1'] },
  filters: {},
  groupBy: [],
  sort: { field: SortOption.EAGLE_ID, direction: SortDirection.ASC },
  ...overrides,
});

export const createBoardResult = (overrides: Partial<BoardResult> = {}): BoardResult => ({
  total: 0,
  limitedCount: 0,
  eagleIds: [],
  rootGroupIds: [],
  groups: {},
  ...overrides,
});

export const createBoardGroup = (overrides: Partial<BoardGroup> & Pick<BoardGroup, 'id'>): BoardGroup => ({
  parentId: '',
  depth: 0,
  option: GroupOption.FANG,
  key: overrides.id,
  eagleCount: 0,
  fullEagleCount: 0,
  childIds: [],
  eagleIds: [],
  ...overrides,
});

export const createEagleEntity = (id: string, version = 'v1'): EagleEntity => ({
  id,
  version,
  updatedAt: '2026-01-01T00:00:00.000Z',
  pelt: { color: 'brown' },
  connectedPlans: null,
  moose: { hasPartner: true, isRestricted: false, code: 'M-1' },
  mooseEssence: 'calm',
  otterName: 'River',
  fox: { name: 'Fox One', number: '1' },
  owl: { name: 'Owl One', number: '2' },
  boar: { name: 'Boar One', number: '3' },
  badgers: ['b1'],
  reducedEntity: null,
  priorityFields: {
    trailStep: 'step',
    trailStepNumber: '4',
    tetherStatus: 'tethered',
    groveRank: 2,
    huntStatus: 'hunting',
    linkStatus: 'linked',
    chosenWolvesStatus: 'chosen',
    isTimeCritical: true,
    latestEventAt: '2026-01-02T00:00:00.000Z',
    mooseCode: 'M-1',
  },
  mooseLocation: { longitude: 34.8, latitude: 32.1 },
});

export const flushPromises = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};
