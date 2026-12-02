import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BehaviorSubject, firstValueFrom, Subject } from 'rxjs';
import { emptyFilterOptions } from '@herd/contract';
import { HerdApi } from '../src/transport/herd-api';
import { createHerdSocket, HerdSocket } from '../src/transport/herd-socket';

const transport = vi.hoisted(() => ({ subscribe: vi.fn(), dispose: vi.fn(), terminate: vi.fn() }));
vi.mock('graphql-ws', () => ({ createClient: () => transport }));
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const query = { herdEnvironment: 'LOCAL' as const, selection: { wolfIds: ['701'] } };

describe('typed immediate options and operation ownership', () => {
  const setup = (response = emptyFilterOptions()) => {
    const execute = vi.fn();
    execute.mockImplementation(async (_document: string, _variables, field: string) =>
      field === 'defineSelection'
        ? { handle: 'handle', ids: 1 }
        : field === 'herdBoardFilters'
          ? response
          : true,
    );
    const socket: HerdSocket = {
      execute,
      subscribe: vi.fn(),
      reconnected$: new Subject<void>(),
      state$: new BehaviorSubject('connected'),
      dispose: async () => undefined,
    };
    return { api: new HerdApi(socket), execute, socket };
  };

  it('uses a query, validates the response, and releases the selection after completion', async () => {
    const { api, execute, socket } = setup();
    expect(await firstValueFrom(api.filterOptionsNow(query))).toEqual(emptyFilterOptions());
    await flush();
    expect(socket.subscribe).not.toHaveBeenCalled();
    expect(execute.mock.calls.map((call) => call[2])).toEqual([
      'defineSelection',
      'herdBoardFilters',
      'releaseSelection',
    ]);
  });

  it('rejects invalid GraphQL JSON instead of caching it', async () => {
    const { api } = setup({ ...emptyFilterOptions(), fangs: [null] });
    await expect(firstValueFrom(api.filterOptionsNow(query))).rejects.toThrow();
  });

  it('cancels the operation when its panel closes and releases its lease', async () => {
    const { api, execute } = setup();
    let signal: AbortSignal | undefined;
    execute.mockImplementation((_document, _variables, field, requestSignal?: AbortSignal) => {
      if (field !== 'herdBoardFilters')
        return Promise.resolve(field === 'defineSelection' ? { handle: 'handle', ids: 1 } : true);
      signal = requestSignal;
      return new Promise((_resolve, reject) =>
        requestSignal?.addEventListener('abort', () => reject(new Error('cancelled'))),
      );
    });
    const subscription = api.filterOptionsNow(query).subscribe();
    await flush();
    subscription.unsubscribe();
    await flush();
    expect(signal?.aborted).toBe(true);
    expect(execute.mock.calls.map((call) => call[2])).toContain('releaseSelection');
  });
});

describe('socket query cancellation', () => {
  it('cancels a pending operation and clears its timeout when aborted', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    transport.subscribe.mockReturnValue(cancel);
    const socket = createHerdSocket('ws://unused', { requestTimeoutMs: 1000 });
    const abort = new AbortController();
    const request = socket.execute('query Test { value }', {}, 'value', abort.signal);
    abort.abort();
    await expect(request).rejects.toMatchObject({ codes: ['ABORTED'] });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await socket.dispose();
  });

  it('does not start an already cancelled operation', async () => {
    const socket = createHerdSocket('ws://unused');
    const abort = new AbortController();
    abort.abort();
    await expect(socket.execute('query Test { value }', {}, 'value', abort.signal)).rejects.toMatchObject({
      codes: ['ABORTED'],
    });
    expect(transport.subscribe).not.toHaveBeenCalled();
    await socket.dispose();
  });

  it('disposes even when a transport completes synchronously', async () => {
    const cancel = vi.fn();
    transport.subscribe.mockImplementation((_request, sink) => {
      sink.next({ data: { value: 1 } });
      sink.complete();
      return cancel;
    });
    const socket = createHerdSocket('ws://unused');
    expect(await socket.execute('query Test { value }', {}, 'value')).toBe(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    await socket.dispose();
  });
});
