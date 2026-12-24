import { vi } from 'vitest';

export interface MockDelayOptions {
  readonly signal?: AbortSignal;
  readonly ref?: boolean;
}

export type MockDelay = (delayMs: number, value?: unknown, options?: MockDelayOptions) => Promise<void>;

export const createMockClock = () => {
  const clock = { nowMs: 0, delaysMs: [] as number[] };
  const delay: MockDelay = async (delayMs, _value, options) => {
    options?.signal?.throwIfAborted();
    clock.delaysMs.push(delayMs);
    clock.nowMs += delayMs;
  };

  vi.spyOn(performance, 'now').mockImplementation(() => clock.nowMs);

  return { clock, delay };
};
