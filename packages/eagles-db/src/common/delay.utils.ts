import { setTimeout as delay } from 'node:timers/promises';

export const delayUntilAborted = (delayMs: number, signal: AbortSignal): Promise<void> =>
  delay(delayMs, undefined, { signal }).catch(() => undefined);
