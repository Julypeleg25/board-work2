import { setTimeout as delay } from 'node:timers/promises';

export const delayUntilShutdown = (delayMs: number, shutdownSignal: AbortSignal): Promise<void> =>
  delay(delayMs, undefined, { signal: shutdownSignal }).catch(() => undefined);
