import { Client, createClient, FormattedExecutionResult } from 'graphql-ws';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { MAX_RETRY_DELAY_MS, NETWORK_RETRY_BASE_MS } from '../subscriptions/retry-defaults';
import { getRetryDelayMs } from '../subscriptions/retry-delay.utils';
import { isPermanentSocketClosure } from './socket-close.codec';

const PONG_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 60_000;
const KEEPALIVE_MS = 10_000;
const CONNECTION_ACK_TIMEOUT_MS = 10_000;

export type Variables = Record<string, unknown>;

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting';

export interface HerdSocket {
  subscribe<Value>(document: string, variables: Variables, field: string): Observable<Value>;
  execute<Value>(document: string, variables: Variables, field: string, signal?: AbortSignal): Promise<Value>;
  readonly reconnected$: Observable<void>;
  readonly state$: Observable<ConnectionState>;
  restart(): void;
  dispose(): Promise<void>;
}

export class HerdGraphQLError extends Error {
  constructor(
    message: string,
    readonly codes: readonly string[],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'HerdGraphQLError';
  }
}

export class HerdSocketClosedError extends Error {
  readonly permanent: boolean;
  constructor(
    readonly closeCode: number,
    readonly closeReason: string,
    options?: ErrorOptions,
  ) {
    super(`socket closed (${closeCode}${closeReason ? `: ${closeReason}` : ''})`, options);
    this.permanent = isPermanentSocketClosure(closeCode);
  }
}

type ExecutionOutcome<Value> = { kind: 'value'; value: Value } | { kind: 'error'; error: unknown };

export function createHerdSocket(url: string): HerdSocket {
  const reconnected = new Subject<void>();
  const state = new BehaviorSubject<ConnectionState>('connecting');
  let connections = 0;
  let stopped = false;
  const retryTimers = new Map<ReturnType<typeof setTimeout>, () => void>();
  let pongTimer: ReturnType<typeof setTimeout> | undefined;
  const client: Client = createClient({
    retryAttempts: Number.POSITIVE_INFINITY,
    shouldRetry: (event) =>
      !(
        typeof event === 'object' &&
        event !== null &&
        'code' in event &&
        typeof event.code === 'number' &&
        isPermanentSocketClosure(event.code)
      ),
    retryWait: (retries) =>
      new Promise<void>((resolve) => {
        if (stopped) {
          resolve();
          return;
        }
        const timer = setTimeout(
          () => {
            retryTimers.delete(timer);
            resolve();
          },
          getRetryDelayMs(retries, NETWORK_RETRY_BASE_MS, MAX_RETRY_DELAY_MS),
        );
        retryTimers.set(timer, resolve);
      }),
    keepAlive: KEEPALIVE_MS,
    connectionAckWaitTimeout: CONNECTION_ACK_TIMEOUT_MS,
    url,
    on: {
      connected: () => {
        if (stopped) {
          return;
        }
        connections += 1;
        if (connections > 1) {
          reconnected.next();
        }
        state.next('connected');
      },
      closed: () => {
        clearTimeout(pongTimer);
        if (!stopped && connections > 0) {
          state.next('reconnecting');
        }
      },
      ping: (received) => {
        if (received || stopped) {
          return;
        }
        clearTimeout(pongTimer);
        pongTimer = setTimeout(() => client.terminate(), PONG_TIMEOUT_MS);
      },
      pong: (received) => {
        if (received) {
          clearTimeout(pongTimer);
        }
      },
    },
  });
  return new GraphqlWsSocket(client, reconnected, state, REQUEST_TIMEOUT_MS, () => {
    stopped = true;
    clearTimeout(pongTimer);
    for (const [timer, resolve] of retryTimers) {
      clearTimeout(timer);
      resolve();
    }
    retryTimers.clear();
    reconnected.complete();
    state.complete();
  });
}

export class GraphqlWsSocket implements HerdSocket {
  private disposed = false;
  private disposal?: Promise<void>;
  private readonly executions = new Set<() => void>();
  private readonly streams = new Set<() => void>();
  readonly reconnected$: Observable<void>;
  readonly state$: Observable<ConnectionState>;

  restart(): void {
    if (!this.disposed) {
      this.client.terminate();
    }
  }

  constructor(
    private readonly client: Client,
    reconnected: Observable<void>,
    state: Observable<ConnectionState>,
    private readonly requestTimeoutMs: number,
    private readonly cleanup: () => void,
  ) {
    this.reconnected$ = reconnected;
    this.state$ = state;
  }

  subscribe<Value>(document: string, variables: Variables, field: string): Observable<Value> {
    return new Observable<Value>((subscriber) => {
      if (this.disposed) {
        subscriber.error(new HerdGraphQLError('socket disposed', ['ABORTED']));
        return;
      }
      const stop = this.client.subscribe(
        { query: document, variables },
        {
          next: (result) => {
            try {
              subscriber.next(fieldOf<Value>(result, field));
            } catch (error) {
              subscriber.error(error);
            }
          },
          error: (error) => subscriber.error(toError(error)),
          complete: () => subscriber.complete(),
        },
      );
      const abort = () => {
        subscriber.error(new HerdGraphQLError('socket disposed', ['ABORTED']));
      };
      this.streams.add(abort);
      return () => {
        this.streams.delete(abort);
        stop();
      };
    });
  }

  execute<Value>(
    document: string,
    variables: Variables,
    field: string,
    signal?: AbortSignal,
  ): Promise<Value> {
    return new Promise<Value>((resolve, reject) => {
      if (this.disposed || signal?.aborted) {
        reject(new HerdGraphQLError(`${field}: cancelled`, ['ABORTED']));
        return;
      }
      let settled = false;
      let value: Value;
      const cancel = this.client.subscribe<Record<string, unknown>>(
        { query: document, variables },
        {
          next: (result) => {
            try {
              value = fieldOf<Value>(result, field);
            } catch (error) {
              settle({ kind: 'error', error });
            }
          },
          error: (error) => settle({ kind: 'error', error: toError(error) }),
          complete: () => settle({ kind: 'value', value }),
        },
      );
      const settle = (outcome: ExecutionOutcome<Value>) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.executions.delete(onAbort);
        if (outcome.kind === 'value') {
          resolve(outcome.value);
        } else {
          reject(outcome.error);
        }
        cancel();
      };
      const timer = setTimeout(
        () =>
          settle({
            kind: 'error',
            error: new HerdGraphQLError(`${field}: no answer within ${this.requestTimeoutMs} ms`, [
              'TIMEOUT',
            ]),
          }),
        this.requestTimeoutMs,
      );
      const onAbort = () =>
        settle({ kind: 'error', error: new HerdGraphQLError(`${field}: cancelled`, ['ABORTED']) });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.executions.add(onAbort);
    });
  }

  dispose(): Promise<void> {
    if (this.disposal) {
      return this.disposal;
    }
    this.disposed = true;
    this.disposal = Promise.resolve().then(() => {
      const cancellations = [...this.streams, ...this.executions];
      this.streams.clear();
      this.executions.clear();
      this.cleanup();
      for (const cancel of cancellations) cancel();
      return this.client.dispose();
    });
    return this.disposal;
  }
}

function fieldOf<Value>(
  result: FormattedExecutionResult<Record<string, unknown>, unknown>,
  field: string,
): Value {
  if (result.errors?.length) {
    throw new HerdGraphQLError(
      result.errors.map((error) => error.message).join('; '),
      result.errors.map((error) => String(error.extensions?.code ?? '')),
    );
  }
  return result.data![field] as Value;
}

function toError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }
  if (Array.isArray(error)) {
    const errors: NonNullable<FormattedExecutionResult['errors']> = error;
    return new HerdGraphQLError(
      errors.map((item) => item.message).join('; '),
      errors.map((item) => String(item.extensions?.code ?? '')),
    );
  }
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number') {
    return new HerdSocketClosedError(error.code, (error as CloseEvent).reason);
  }
  return new Error(String(error));
}
