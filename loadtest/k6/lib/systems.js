// The two systems' client protocols, as their own web clients use them.
//
// before = board lab board-api (HEAD reproduction):
//   board      subscription herdBoardSearch (whole tree + filter options in every emission, re-run on any change)
//   options    HTTP query herdBoardFilters (on demand), details HTTP query eaglesByIds, versions eagleVersionUpdates
//   map        HTTP eaglesByIds in chunks of 500 for every listed eagle
//   search     the board re-opened with a mooseCodes filter
// after = herd-board:
//   board      subscription board, selection inline (shared result; a complete snapshot only when it changes)
//   closed     subscription boardCount (exact total on subscribe and when it changes)
//   options    subscription boardFilterOptions, one per distinct selection on the socket
//   details    query eaglesByIds over the socket in calls of 200 ids, then updateEntityVersionSubscriptions with
//              the fetched versions; pushes arrive on the socket's one entityVersionChanges stream
//   map        the same fetch and watch for every listed eagle (one document shape for every renderer)
//   search     the same board with filters.mooseCode (the client changes the query)
import http from 'k6/http';
import { setTimeout } from 'k6/timers';
import { payloadOf } from './gql.js';
import { applyBoardDelta } from './board-delta.js';
import {
  HERD_BOARD,
  HERD_BOARD_COUNT,
  HERD_BOARD_ROWS,
  HERD_BOARD_UPDATES,
  HERD_CHANGES,
  HERD_EAGLES,
  HERD_OPTIONS,
  HERD_WATCH,
} from './herd-documents.js';

// BOARD_DELTAS=1: herd-board boards use the boardUpdates stream (one snapshot, then deltas) instead of `board`.
const BOARD_DELTAS = __ENV.BOARD_DELTAS === '1';
// BOARD_ROWS=1: herd-board boards use the boardRows stream: the client is sent every member's row (a snapshot in
// chunks, then changed rows and removed ids) and builds the board itself. k6 cannot run the client's store, so this
// client only receives: it paints on the first chunk and counts what follows. A client that parses every message
// keeps the members and reports the keys of the first grouping when that is a plain column.
const BOARD_ROWS = __ENV.BOARD_ROWS === '1';
// Index in a board row (the contract's BOARD_ROW_COLUMNS) of the groupings whose key is one column.
const ROW_GROUP_COLUMN = {
  TRAIL_STEP: 6, TANGLE: 7, TANGLE_REASON: 8, CLAN: 9, TETHER_STATUS: 10, CHOSEN_WOLVES_STATUS: 11, FANG: 12,
  HUNT_STATUS: 13, OWL_CALL: 14, FOX_NAME: 15, MOOSE_MEADOW: 16, BITE_CAUSE: 17, OTTER_NAME: 18,
};

/**
 * A board on the boardRows stream. Besides `onResult`, `handlers.onSnapshotChunk(bytes, complete)` is called for
 * every snapshot chunk after the first, so snapshot traffic is not counted as board updates.
 */
function openRowsBoard(socket, spec, boardId, handlers, parseEvery) {
  let painted = false;
  const members = parseEvery ? new Map() : null;
  const keyColumn = ROW_GROUP_COLUMN[spec.groupBy[0]];
  return socket.operate(
    HERD_BOARD_ROWS,
    { id: boardId, q: herdQuery(spec) },
    {
      onNext: (raw) => {
        if (painted && !parseEvery) {
          const head = raw.slice(0, 200);
          if (head.indexOf('"kind":"snapshot"') < 0) return handlers.onResult(null, raw.length);
          if (handlers.onSnapshotChunk) handlers.onSnapshotChunk(raw.length, head.indexOf('"complete":true') >= 0);
          return undefined;
        }
        const payload = payloadOf(raw);
        if (payload.errors) return handlers.onError(JSON.stringify(payload.errors).slice(0, 200));
        const event = payload.data.boardRows;
        const rows = JSON.parse(event.rows);
        const isFirst = !painted;
        painted = true;
        if (!parseEvery) {
          handlers.onResult({ total: event.total, ids: rows.map((row) => row[0]), keys: [] }, raw.length);
          if (handlers.onSnapshotChunk && event.complete) handlers.onSnapshotChunk(0, true);
          return undefined;
        }
        if (event.kind === 'snapshot' && event.reset) members.clear();
        for (const row of rows) members.set(row[0], row);
        for (const id of event.removedIds || []) members.delete(id);
        const keys = [];
        if (keyColumn !== undefined) for (const row of members.values()) keys.push(row[keyColumn]);
        handlers.onResult({ total: members.size, ids: [...members.keys()], keys }, raw.length);
        return isFirst;
      },
      onError: (raw) => handlers.onError(String(raw).slice(0, 200)),
    },
  );
}

// The board lab's baseline API (apps/board-api/src/graphql/schema.graphql): `input`, a typed tree, filter options
// by a separate query, details by id list, and the version feed `eagleVersionUpdates`. The lab has no search-box
// subscription; `search` re-opens the board with a mooseCodes filter, as the client does.
const LAB_SEARCH = `subscription($i: HerdBoardQueryInput!) {
  herdBoardSearch(input: $i) { fullQueryEagleCount tree { id parentId childrenIds name } }
}`;
const LAB_OPTIONS = `query($i: HerdBoardQueryInput!) { herdBoardFilters(input: $i) }`;
const LAB_EAGLES = `query($ids: [String!]!) { eaglesByIds(ids: $ids) { id eagleEntity moose otterName fox { name } } }`;
const LAB_VERSIONS = `subscription($ids: [String!]!) { eagleVersionUpdates(ids: $ids) { id updatedAt } }`;

/** The mutation is rejected with this code until the socket's entityVersionChanges stream is registered. */
const VERSION_STREAM_REQUIRED = 'ENTITY_VERSION_CHANGES_STREAM_REQUIRED';

const chunk = (ids, size) => {
  const out = [];
  for (let chunkStart = 0; chunkStart < ids.length; chunkStart += size) out.push(ids.slice(chunkStart, chunkStart + size));
  return out;
};

/** Leaf ids of a lab tree in display order (folders sorted as sent). */
function labLeaves(tree, rootId) {
  const ids = [];
  const keys = [];
  const visit = (id, depth) => {
    const node = tree[id];
    if (!node || !node.childrenIds) return;
    for (const child of node.childrenIds) {
      const childNode = tree[child];
      if (childNode && childNode.childrenIds) {
        if (depth === 0) keys.push(child.slice(id.length + 1));
        visit(child, depth + 1);
      } else ids.push(child);
    }
  };
  visit(rootId, 0);
  return { ids, keys };
}

/** Leaf ids and root keys of a herd-board BoardResult in display order. */
function herdLeaves(result) {
  if (!result.rootGroupIds.length) return { ids: result.eagleIds, keys: [] };
  const ids = [];
  const visit = (groupId) => {
    const group = result.groups[groupId];
    for (const child of group.childIds) visit(child);
    for (const id of group.eagleIds) ids.push(id);
  };
  result.rootGroupIds.forEach(visit);
  return { ids, keys: result.rootGroupIds.map((id) => result.groups[id].key) };
}

export const before = {
  name: 'before',
  /** handlers.onResult({ total, ids, keys } | null when not parsed, bytes) per emission. */
  openBoard(socket, spec, boardId, handlers, parseEvery = false) {
    let first = true;
    const input = {
      boardId,
      scope: 'global',
      boardKind: 'eagle',
      herdMode: 'ACTIVE',
      ...spec.selection,
      groupBy: spec.groupBy,
      filters: spec.filters,
      queryLimit: spec.limit,
      ...(spec.sort ? { orderBy: spec.sort.field, orderByType: spec.sort.direction } : {}),
    };
    return socket.operate(
      LAB_SEARCH,
      { i: input },
      {
        onNext: (raw) => {
          if (!first && !parseEvery) return handlers.onResult(null, raw.length);
          first = false;
          const payload = payloadOf(raw);
          if (payload.errors) return handlers.onError(JSON.stringify(payload.errors).slice(0, 200));
          const search = payload.data.herdBoardSearch;
          const nodes = typeof search.tree === 'string' ? JSON.parse(search.tree) : search.tree;
          const tree = Array.isArray(nodes)
            ? Object.fromEntries(nodes.map((node) => [node.id, node]))
            : nodes;
          const { ids, keys } = labLeaves(tree, boardId);
          handlers.onResult({ total: search.fullQueryEagleCount, ids, keys }, raw.length);
        },
        onError: (raw) => handlers.onError(String(raw).slice(0, 200)),
      },
    );
  },
  /** Filter options on demand (the lab's pods run FILTER_OPTIONS=on-demand): one HTTP query per distinct selection. */
  openOptions(scenarioContext, socket, spec, onFirst, onError = () => {}) {
    const key = JSON.stringify(spec.selection);
    scenarioContext.optionKeys = scenarioContext.optionKeys || {};
    if (scenarioContext.optionKeys[key]) return;
    scenarioContext.optionKeys[key] = true;
    const started = Date.now();
    const input = {
      boardId: 'options',
      scope: 'global',
      boardKind: 'eagle',
      ...spec.selection,
      groupBy: [],
      queryLimit: 1,
    };
    http
      .asyncRequest('POST', scenarioContext.httpUrl, JSON.stringify({ query: LAB_OPTIONS, variables: { i: input } }), {
        headers: { 'content-type': 'application/json' },
        timeout: '120s',
        tags: { op: 'options' },
      })
      .then((response) => {
        if (response.status === 200 && response.body && response.body.indexOf('"errors"') < 0)
          onFirst(Date.now() - started, response.body.length);
        else onError(`options HTTP ${response.status}`);
      })
      .catch(onError);
  },
  /** Visible window details: one HTTP call. Resolves with bytes. */
  async details(scenarioContext, ids) {
    const response = await http.asyncRequest(
      'POST',
      scenarioContext.httpUrl,
      JSON.stringify({ query: LAB_EAGLES, variables: { ids } }),
      {
        headers: { 'content-type': 'application/json' },
        timeout: '120s',
        tags: { op: 'details' },
      },
    );
    if (response.status !== 200 || !response.body || response.body.indexOf('"errors"') >= 0)
      throw new Error(`details ${response.status}`);
    return response.body.length;
  },
  /** Version feed for the visible window; onChange(changedIds) per emission after the first. */
  watch(scenarioContext, socket, ids, onChange) {
    let last = null;
    return socket.operate(
      LAB_VERSIONS,
      { ids },
      {
        onNext: (raw) => {
          const payload = payloadOf(raw);
          const versions = (payload.data && payload.data.eagleVersionUpdates) || [];
          const current = {};
          for (const versionRecord of versions) current[versionRecord.id] = versionRecord.updatedAt;
          if (last) {
            const changed = Object.keys(current).filter((id) => current[id] !== last[id]);
            if (changed.length) onChange(changed, raw.length);
          }
          last = current;
        },
      },
    );
  },
  /** Map data for every listed eagle: HTTP eaglesByIds in chunks of 500. Resolves with bytes. */
  async map(scenarioContext, socket, ids) {
    let bytes = 0;
    const responses = await Promise.all(
      chunk(ids, 500).map((part) =>
        http.asyncRequest(
          'POST',
          scenarioContext.httpUrl,
          JSON.stringify({ query: LAB_EAGLES, variables: { ids: part } }),
          {
            headers: { 'content-type': 'application/json' },
            timeout: '180s',
            tags: { op: 'map' },
          },
        ),
      ),
    );
    for (const mapResponse of responses) {
      if (mapResponse.status !== 200) throw new Error(`map ${mapResponse.status}`);
      bytes += mapResponse.body ? mapResponse.body.length : 0;
    }
    return bytes;
  },
  /** Search box: the board re-opened with a mooseCodes filter (the lab client narrows the query). onFirst(count, bytes). */
  search(scenarioContext, socket, spec, boardId, listedIds, text, onFirst, onError) {
    let first = true;
    const input = {
      boardId: `${boardId}-search`,
      scope: 'global',
      boardKind: 'eagle',
      ...spec.selection,
      groupBy: [],
      filters: { ...(spec.filters || {}), mooseCodes: [text] },
      queryLimit: spec.limit,
    };
    return socket.operate(
      LAB_SEARCH,
      { i: input },
      {
        onNext: (raw) => {
          if (!first) return;
          first = false;
          const payload = payloadOf(raw);
          if (payload.errors) return onError(JSON.stringify(payload.errors).slice(0, 200));
          onFirst(payload.data.herdBoardSearch.fullQueryEagleCount, raw.length);
        },
        onError: (raw) => onError(String(raw).slice(0, 200)),
      },
    );
  },
};

/** The candidate's board query: the selection is sent inline and the service applies the display limit itself. */
const herdQuery = (spec) => ({
  herdEnvironment: 'LOCAL',
  selection: spec.selection,
  filters: spec.filters,
  groupBy: spec.groupBy,
  ...(spec.sort ? { sort: spec.sort } : {}),
});

export const after = {
  name: 'after',
  /**
   * handlers.onResult({ total, ids, keys } | null when not parsed, bytes) per emission. Every message is a snapshot,
   * or with BOARD_DELTAS=1 one snapshot followed by deltas, which a parsing client applies to the result it holds.
   */
  openBoard(socket, spec, boardId, handlers, parseEvery = false) {
    if (BOARD_ROWS) return openRowsBoard(socket, spec, boardId, handlers, parseEvery);
    let painted = false;
    let held = null; // { version, result }: only kept by a client that parses every message
    const parse = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
    return socket.operate(
      BOARD_DELTAS ? HERD_BOARD_UPDATES : HERD_BOARD,
      { id: boardId, q: herdQuery(spec) },
      {
        onNext: (raw) => {
          if (painted && !parseEvery) return handlers.onResult(null, raw.length);
          const payload = payloadOf(raw);
          if (payload.errors) return handlers.onError(JSON.stringify(payload.errors).slice(0, 200));
          painted = true;
          const event = BOARD_DELTAS ? payload.data.boardUpdates : payload.data.board;
          let result;
          if (event.kind === 'delta') {
            if (!held || held.version !== event.baseVersion) return handlers.onError('delta version gap');
            result = applyBoardDelta(held.result, parse(event.delta));
          } else {
            result = parse(event.result);
          }
          if (parseEvery) held = { version: event.version, result };
          const { ids, keys } = herdLeaves(result);
          handlers.onResult({ total: result.total, ids, keys }, raw.length);
        },
        onError: (raw) => handlers.onError(String(raw).slice(0, 200)),
      },
    );
  },
  /** A closed (saved) board: its exact total on subscribe and whenever the total changes. */
  openBoardCount(socket, spec, boardId, onTotal, onError = () => {}) {
    return socket.operate(
      HERD_BOARD_COUNT,
      { id: boardId, q: { herdEnvironment: 'LOCAL', selection: spec.selection, filters: spec.filters } },
      {
        onNext: (raw) => {
          const payload = payloadOf(raw);
          if (payload.errors) return onError(JSON.stringify(payload.errors).slice(0, 200));
          onTotal(payload.data.boardCount.total, raw.length);
        },
        onError: (raw) => onError(String(raw).slice(0, 200)),
      },
    );
  },
  /** One options subscription per distinct selection per socket, as the client library does. */
  openOptions(scenarioContext, socket, spec, onFirst, onError = () => {}) {
    const key = JSON.stringify(spec.selection);
    scenarioContext.optionKeys = scenarioContext.optionKeys || {};
    if (scenarioContext.optionKeys[key]) return;
    scenarioContext.optionKeys[key] = true;
    const started = Date.now();
    let first = true;
    socket.operate(
      HERD_OPTIONS,
      { q: { herdEnvironment: 'LOCAL', selection: spec.selection } },
      {
        onNext: (raw) => {
          if (!first) return;
          const payload = payloadOf(raw);
          if (payload.errors) return onError(JSON.stringify(payload.errors).slice(0, 200));
          first = false;
          onFirst(Date.now() - started, raw.length);
        },
        onError,
      },
    );
  },
  ensureChanges(scenarioContext, socket, onPush) {
    scenarioContext.changeListeners = scenarioContext.changeListeners || new Set();
    scenarioContext.changeListeners.add(onPush);
    if (scenarioContext.changesOpen) return;
    scenarioContext.changesOpen = true;
    socket.operate(
      HERD_CHANGES,
      {},
      {
        onNext: (raw) => {
          const changes = payloadOf(raw).data.entityVersionChanges;
          for (const listener of scenarioContext.changeListeners) listener(changes, raw.length);
        },
      },
    );
  },
  /** Watches entities from the versions the client already holds; a different current version is pushed at once. */
  async watchEntities(socket, entities) {
    const watch = [...new Map(entities.map((entity) => [entity.id, { id: entity.id, version: entity.version }])).values()];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        return await socket.request(HERD_WATCH, { watch });
      } catch (error) {
        if (String(error).indexOf(VERSION_STREAM_REQUIRED) < 0) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error('watchEntities: entityVersionChanges never registered');
  },
  /** Full entity documents by id; the candidate has one document shape for every renderer. */
  async fetch(socket, ids) {
    let bytes = 0;
    const entities = [];
    const requests = chunk(ids, 200);
    const parts = [];
    let next = 0;
    const worker = async () => {
      while (next < requests.length) {
        const part = requests[next++];
        parts.push(await socket.request(HERD_EAGLES, { ids: part }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, requests.length) }, worker));
    for (const data of parts) {
      for (const item of data.eagles) entities.push({ id: item.id, version: item.version });
      bytes += JSON.stringify(data).length;
    }
    return { bytes, entities };
  },
  async details(scenarioContext, ids, socket) {
    const { bytes, entities } = await after.fetch(socket, ids);
    scenarioContext.detailEntities = entities;
    return bytes;
  },
  watch(scenarioContext, socket, ids, onChange) {
    after.ensureChanges(scenarioContext, socket, (changes, bytes) => {
      const changed = changes.map((change) => change.id);
      if (changed.length) onChange(changed, bytes);
    });
    return after.watchEntities(socket, scenarioContext.detailEntities || ids.map((id) => ({ id, version: null })));
  },
  async map(scenarioContext, socket, ids) {
    after.ensureChanges(scenarioContext, socket, () => {});
    const { bytes, entities } = await after.fetch(socket, ids);
    await after.watchEntities(socket, entities);
    return bytes;
  },
  search(scenarioContext, socket, spec, boardId, listedIds, text, onFirst, onError) {
    const searched = { ...spec, filters: { ...spec.filters, mooseCode: [text] } };
    return after.openBoard(socket, searched, `${boardId}-search`, {
      onResult: (result, bytes) => result && onFirst(result.total, bytes),
      onError,
    });
  },
};

export const SYSTEMS = { before, after };
