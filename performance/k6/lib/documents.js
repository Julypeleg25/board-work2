// The GraphQL operations the scenarios send. Keep them equal to what the real client sends
// (packages/client/src/transport/herd-api.ts): a scenario that asks for other fields measures another workload.
export const BOARD_SUBSCRIPTION = `subscription($boardId: ID!, $query: BoardQueryInput!) {
  board(boardId: $boardId, query: $query) { boardId result }
}`;

export const BOARD_COUNT_SUBSCRIPTION = `subscription($boardId: ID!, $query: BoardCountQueryInput!) {
  boardCount(boardId: $boardId, query: $query) { boardId total }
}`;

export const FILTER_OPTIONS_SUBSCRIPTION = `subscription($query: FilterOptionsQueryInput!) {
  boardFilterOptions(query: $query)
}`;

export const EAGLE_SEARCH_SUBSCRIPTION = `subscription($input: EagleCodeSearchInput!) {
  searchEagleIds(input: $input)
}`;

export const ENTITY_VERSION_CHANGES_SUBSCRIPTION = `subscription($characterType: CharacterType!) {
  entityVersionChanges(characterType: $characterType) { id version }
}`;

export const UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION = `mutation(
  $entitiesToWatch: [EntityVersionSubscriptionInput!]
  $entityIdsToUnwatch: [ID!]
) {
  updateEntityVersionSubscriptions(entitiesToWatch: $entitiesToWatch, entityIdsToUnwatch: $entityIdsToUnwatch) {
    subscribedEntityCount
  }
}`;

export const EAGLES_QUERY = `query($characterType: CharacterType!, $ids: [ID!]!) {
  eaglesByIds(characterType: $characterType, ids: $ids) { id version updatedAt pelt connectedPlans moose mooseEssence otterName fox owl boar badgers reducedEntity priorityFields mooseLocation }
}`;
