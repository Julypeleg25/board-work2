export interface MockDelayOptions {
  readonly signal?: AbortSignal;
}

export type MockDelay = (delayMs: number, value?: unknown, options?: MockDelayOptions) => Promise<void>;

export const createMockDelay = () => {
  const delaysMs: number[] = [];
  const delay: MockDelay = async (delayMs, _value, options) => {
    options?.signal?.throwIfAborted();
    delaysMs.push(delayMs);
  };

  return { delaysMs, delay };
};
