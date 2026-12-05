// The candidate's GraphQL documents. Same operations and fields as packages/client/src/transport/herd-api.ts (k6
// cannot import TypeScript). This file imports nothing, so loadtest/test/campaign.spec.mjs can load it in Node and
// validate each document against the service's schema.graphql.
export const HERD_BOARD = `subscription($id: ID!, $q: BoardQueryInput!) {
  board(boardId: $id, query: $q) { kind boardId result }
}`;
export const HERD_BOARD_UPDATES = `subscription($id: ID!, $q: BoardQueryInput!) {
  boardUpdates(boardId: $id, query: $q) { kind boardId version baseVersion result delta }
}`;
// `rows` is last, so a client can tell a snapshot chunk from changes by the start of the message without parsing it.
export const HERD_BOARD_ROWS = `subscription($id: ID!, $q: BoardQueryInput!) {
  boardRows(boardId: $id, query: $q) { kind boardId sequence reset complete total removedIds asOf rowAsOf labels rows }
}`;
export const HERD_BOARD_COUNT = `subscription($id: ID!, $q: BoardCountQueryInput!) {
  boardCount(boardId: $id, query: $q) { kind boardId total }
}`;
export const HERD_OPTIONS = `subscription($q: FilterOptionsQueryInput!) { boardFilterOptions(query: $q) }`;
export const HERD_EAGLES = `query($ids: [ID!]!) { eagles: eaglesByIds(ids: $ids) { id version updatedAt pelt connectedPlans moose mooseEssence otterName fox owl boar badgers reducedEntity priorityFields mooseLocation } }`;
export const HERD_CHANGES = `subscription { entityVersionChanges { id version } }`;
export const HERD_WATCH = `mutation($watch: [EntityVersionSubscriptionInput!], $unwatch: [ID!]) {
  updateEntityVersionSubscriptions(entitiesToWatch: $watch, entityIdsToUnwatch: $unwatch) { subscribedEntityCount }
}`;
export const HERD_DOCUMENTS = { HERD_BOARD, HERD_BOARD_UPDATES, HERD_BOARD_ROWS, HERD_BOARD_COUNT, HERD_OPTIONS, HERD_EAGLES, HERD_CHANGES, HERD_WATCH };
