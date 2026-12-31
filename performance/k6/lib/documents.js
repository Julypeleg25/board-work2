// The GraphQL operations the scenarios send. Keep them equal to what the real client sends: a scenario that
// asks for other fields measures another workload.
export const BOARD_SUBSCRIPTION = `subscription($boardId: ID!, $query: BoardQueryInput!) {
  board(boardId: $boardId, query: $query) { boardId result }
}`;

export const BOARD_COUNT_SUBSCRIPTION = `subscription($boardId: ID!, $query: BoardCountQueryInput!) {
  boardCount(boardId: $boardId, query: $query) { boardId total }
}`;

export const FILTER_OPTIONS_SUBSCRIPTION = `subscription($query: FilterOptionsQueryInput!) {
  boardFilterOptions(query: $query)
}`;
