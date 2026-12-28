import { setTimeout as wait } from 'node:timers/promises';

export const pause = async (durationMs: number, signal: AbortSignal): Promise<void> => {
  await wait(durationMs, undefined, { signal }).catch(() => undefined);
};
