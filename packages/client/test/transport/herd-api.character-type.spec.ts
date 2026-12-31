import { readFileSync } from 'node:fs';
import { CharacterType } from '@herd/models';
import { buildSchema, parse, validate } from 'graphql';
import { NEVER, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { EagleView } from '../../src/eagle-views/eagle-views.constants';
import {
  BOARD_COUNT_SUBSCRIPTION,
  BOARD_FILTER_OPTIONS_SUBSCRIPTION,
  BOARD_SUBSCRIPTION,
  EAGLES_QUERY,
  ENTITY_VERSION_CHANGES_SUBSCRIPTION,
  HerdApi,
  SEARCH_EAGLE_IDS_SUBSCRIPTION,
  UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
} from '../../src/transport/herd-api';
import type { HerdSocket } from '../../src/transport/herd-socket';
import { createBoardQuery } from '../helpers/test-data';

const schema = buildSchema(
  readFileSync(new URL('../../../service/src/api/graphql/schema.graphql', import.meta.url), 'utf8'),
);

const getValidationMessages = (document: string): string[] =>
  validate(schema, parse(document)).map((error) => error.message);

const createApi = (characterType: CharacterType) => {
  const socket = {
    subscribe: vi.fn<HerdSocket['subscribe']>(() => NEVER),
    execute: vi.fn(() => Promise.resolve([])),
    reconnected$: NEVER,
    state$: of('connected'),
    restart: vi.fn(),
    dispose: vi.fn(),
  };

  return { socket, api: new HerdApi(socket as unknown as HerdSocket, characterType) };
};

describe('the character type in the documents the client sends', () => {
  it('sends only documents that are valid against the service schema', () => {
    for (const document of [
      BOARD_SUBSCRIPTION,
      BOARD_COUNT_SUBSCRIPTION,
      BOARD_FILTER_OPTIONS_SUBSCRIPTION,
      SEARCH_EAGLE_IDS_SUBSCRIPTION,
      ENTITY_VERSION_CHANGES_SUBSCRIPTION,
      EAGLES_QUERY,
      UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
    ]) {
      expect(getValidationMessages(document)).toEqual([]);
    }
  });

  it('is accepted with each of the five values on every path that takes it', () => {
    for (const characterType of Object.values(CharacterType)) {
      expect(
        getValidationMessages(`query {
          eaglesByIds(characterType: ${characterType}, ids: ["1"]) { id }
          bankEagleIds(input: { characterType: ${characterType}, foxIds: ["f"] })
        }`),
      ).toEqual([]);
      expect(
        getValidationMessages(
          `subscription { entityVersionChanges(characterType: ${characterType}) { id } }`,
        ),
      ).toEqual([]);
      expect(
        getValidationMessages(`subscription {
          board(boardId: "b", query: { characterType: ${characterType}, selection: {}, groupBy: [] }) { boardId }
        }`),
      ).toEqual([]);
      expect(
        getValidationMessages(`subscription {
          boardCount(boardId: "b", query: { characterType: ${characterType}, selection: {} }) { total }
        }`),
      ).toEqual([]);
      expect(
        getValidationMessages(
          `subscription { boardFilterOptions(query: { characterType: ${characterType}, selection: {} }) }`,
        ),
      ).toEqual([]);
      expect(
        getValidationMessages(`subscription {
          board(boardId: "b", query: {
            characterType: ${characterType}, selection: { eagleIds: ["1"] }, filters: { mooseCodes: ["ab"] }, groupBy: []
          }) { boardId }
        }`),
      ).toEqual([]);
      expect(
        getValidationMessages(
          `subscription { searchEagleIds(input: { characterType: ${characterType}, eagleIds: ["1"], text: "ab" }) }`,
        ),
      ).toEqual([]);
    }
  });

  it('is required on every path that takes it', () => {
    for (const document of [
      `query { eaglesByIds(ids: ["1"]) { id } }`,
      `query { bankEagleIds(input: { foxIds: ["f"] }) }`,
      `subscription { entityVersionChanges { id } }`,
      `subscription { board(boardId: "b", query: { selection: {}, groupBy: [] }) { boardId } }`,
      `subscription { boardCount(boardId: "b", query: { selection: {} }) { total } }`,
      `subscription { boardFilterOptions(query: { selection: {} }) }`,
      `subscription { searchEagleIds(input: { eagleIds: ["1"], text: "ab" }) }`,
      `subscription { board(boardId: "b", query: { selection: { eagleIds: ["1"] }, filters: { mooseCodes: ["ab"] }, groupBy: [] }) { boardId } }`,
    ]) {
      expect(getValidationMessages(document)).toHaveLength(1);
    }
  });

  it('cannot be an earlier name of a value, a reality or the earlier field name', () => {
    for (const characterType of ['ACTIVE', 'LIVE', '"OPERATIONAL"', '0', '1', '2', '"0"', 'null']) {
      expect(
        getValidationMessages(`query { eaglesByIds(characterType: ${characterType}, ids: ["1"]) { id } }`),
      ).toHaveLength(1);
      expect(
        getValidationMessages(
          `subscription { entityVersionChanges(characterType: ${characterType}) { id } }`,
        ),
      ).toHaveLength(1);
      expect(
        getValidationMessages(
          `query { bankEagleIds(input: { characterType: ${characterType}, foxIds: ["f"] }) }`,
        ),
      ).toHaveLength(1);
      expect(
        getValidationMessages(`subscription {
          board(boardId: "b", query: { characterType: ${characterType}, selection: {}, groupBy: [] }) { boardId }
        }`),
      ).toHaveLength(1);
      expect(
        getValidationMessages(
          `subscription { boardFilterOptions(query: { characterType: ${characterType}, selection: {} }) }`,
        ),
      ).toHaveLength(1);
      expect(
        getValidationMessages(
          `subscription { searchEagleIds(input: { characterType: ${characterType}, eagleIds: ["1"] }) }`,
        ),
      ).toHaveLength(1);
    }
    expect(
      getValidationMessages(`query { bankEagleIds(input: { herdMode: OPERATIONAL, foxIds: ["f"] }) }`).length,
    ).toBeGreaterThan(0);
  });

  it('is not taken by the planning names lookup', () => {
    expect(getValidationMessages(`query { eaglePlanningNames(eagleId: "1") { wolfNames } }`)).toEqual([]);
  });
});

describe('the character type in the requests of HerdApi', () => {
  it('forwards the character type of a board, count and filter-options query unchanged', () => {
    const { socket, api } = createApi(CharacterType.OPERATIONAL);
    const query = createBoardQuery({ characterType: CharacterType.TRAINING });

    api.boardEvents('b1', query).subscribe();
    api.boardCount('b1', query).subscribe();
    api.boardFilterOptions(query).subscribe();

    expect(socket.subscribe.mock.calls.map(([, variables]) => variables)).toEqual([
      { boardId: 'b1', query },
      { boardId: 'b1', query },
      { query: { characterType: CharacterType.TRAINING, selection: query.selection } },
    ]);
  });

  it('searches eagle ids with the configured character type', () => {
    const { socket, api } = createApi(CharacterType.FLYING_DRILL);

    api.searchEagleIds({ eagleIds: ['101', '102'], text: 'ab' }).subscribe();

    expect(socket.subscribe).toHaveBeenCalledExactlyOnceWith(
      SEARCH_EAGLE_IDS_SUBSCRIPTION,
      { input: { characterType: CharacterType.FLYING_DRILL, eagleIds: ['101', '102'], text: 'ab' } },
      'searchEagleIds',
    );
  });

  it('opens the entity version stream and fetches entities with the configured character type', async () => {
    const { socket, api } = createApi(CharacterType.FLYING_DRILL);

    api.entityVersionChanges().subscribe();
    api.fetchEagles(EagleView.ROW, ['101'], () => undefined);
    await Promise.resolve();

    expect(socket.subscribe).toHaveBeenCalledExactlyOnceWith(
      ENTITY_VERSION_CHANGES_SUBSCRIPTION,
      { characterType: CharacterType.FLYING_DRILL },
      'entityVersionChanges',
    );
    expect(socket.execute).toHaveBeenCalledExactlyOnceWith(
      EAGLES_QUERY,
      { characterType: CharacterType.FLYING_DRILL, ids: ['101'] },
      'eaglesByIds',
      expect.any(AbortSignal),
    );
  });
});
