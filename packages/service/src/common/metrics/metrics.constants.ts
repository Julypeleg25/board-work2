export const FETCH_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120,
];

export const CHANGE_POLL_DURATION_BUCKETS_SECONDS = [
  0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30,
];

export const RESULT_ITEM_COUNT_BUCKETS = [0, 10, 50, 100, 500, 1_000, 2_500, 5_000, 10_000];

export const CHANGE_POLL_STATUS = {
  SUCCESS: 'success',
  FAILED: 'failed',
} as const;
