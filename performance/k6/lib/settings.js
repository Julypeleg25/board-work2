// Every setting of a scenario comes from the environment, so one script runs unchanged against any environment.
const read = (name, fallback) => (__ENV[name] !== undefined && __ENV[name] !== '' ? __ENV[name] : fallback);
const readNumber = (name, fallback) => Number(read(name, fallback));

export const settings = {
  // Where the API service answers. Behind a proxy or a load balancer when there is more than one pod.
  webSocketUrl: read('SERVICE_WS_URL', 'ws://127.0.0.1:8090/graphql'),
  // Where performance/writer/source-writer.mjs answers. Only the scenarios that change data use it.
  writerUrl: read('WRITER_URL', 'http://127.0.0.1:9500'),
  characterType: read('CHARACTER_TYPE', 'OPERATIONAL'),
  // The number of eagles the data was generated with. The board catalog is computed from it.
  eagles: readNumber('EAGLES', 200000),
  users: readNumber('USERS', 10),
  durationSeconds: readNumber('DURATION_S', 60),
  rampSeconds: readNumber('RAMP_S', 10),
  // small: about 50 eagles. medium: about 1,000. large: the result limit. mixed: all three in turn.
  boardSize: read('BOARD_SIZE', 'mixed'),
  // mixed: the boards of the catalog take its filters in turn. none: no board has a filter.
  boardFilters: read('BOARD_FILTERS', 'mixed'),
  // How many different boards the clients choose from. 1 makes every client share one query.
  distinctBoards: readNumber('DISTINCT_BOARDS', 50),
  boardsPerUser: readNumber('BOARDS_PER_USER', 1),
  firstResultTimeoutSeconds: readNumber('FIRST_RESULT_TIMEOUT_S', 60),
};
