/** Caps the exponent: beyond it the exponential term already exceeds any configured maximum delay. */
const MAX_BACKOFF_EXPONENT = 16;

/**
 * Full-jitter capped exponential backoff: a random delay of at least 1 ms, up to
 * `min(maxDelayMs, baseDelayMs * 2^retryIndex)`. `retryIndex` is zero-based.
 */
export const getRetryDelayMs = (
  retryIndex: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random,
): number => {
  const delayLimitMs = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(retryIndex, MAX_BACKOFF_EXPONENT));

  return Math.max(1, Math.floor(random() * delayLimitMs));
};
