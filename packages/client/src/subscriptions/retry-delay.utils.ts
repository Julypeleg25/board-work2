const MAX_BACKOFF_EXPONENT = 16;

export const getRetryDelayMs = (
  retryIndex: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random,
): number => {
  const delayLimitMs = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(retryIndex, MAX_BACKOFF_EXPONENT));

  return Math.max(1, Math.floor(random() * delayLimitMs));
};
