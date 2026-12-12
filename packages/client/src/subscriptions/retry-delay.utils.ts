export const getRetryDelayMs = (
  retryIndex: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random,
): number => {
  const delayLimitMs = Math.min(maxDelayMs, baseDelayMs * 2 ** retryIndex);

  return Math.max(1, Math.floor(random() * delayLimitMs));
};
