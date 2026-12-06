import { Client, ClientOptions, createClient, FormattedExecutionResult } from 'graphql-ws';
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

export interface HerdSocketOptions extends Omit<ClientOptions, 'url' | 'on'> {
  maxRetryDelayMs?: number;
  pongTimeoutMs?: number;
  requestTimeoutMs?: number;
}

type ExecutionOutcome<Value> = { kind: 'value'; value: Value } | { kind: 'error'; error: unknown };

interface ReceivedValue<Value> {
  result: Value;
}

export function createHerdSocket(url: string, options: HerdSocketOptions = {}): HerdSocket {
  const {
    maxRetryDelayMs = MAX_RETRY_DELAY_MS,
    pongTimeoutMs = PONG_TIMEOUT_MS,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
    ...clientOptions
  } = options;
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
          getRetryDelayMs(retries, NETWORK_RETRY_BASE_MS, maxRetryDelayMs),
        );
        retryTimers.set(timer, resolve);
      }),
    keepAlive: KEEPALIVE_MS,
    connectionAckWaitTimeout: CONNECTION_ACK_TIMEOUT_MS,
    ...clientOptions,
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
        pongTimer = setTimeout(() => client.terminate(), pongTimeoutMs);
      },
      pong: (received) => {
        if (received) {
          clearTimeout(pongTimer);
        }
      },
    },
  });
  return new GraphqlWsSocket(client, reconnected, state, requestTimeoutMs, () => {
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
    state: Observable<ConnectionState> = new BehaviorSubject<ConnectionState>('connected'),
    private readonly requestTimeoutMs = REQUEST_TIMEOUT_MS,
    private readonly cleanup: () => void = () => undefined,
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
      let value: ReceivedValue<Value> | undefined;
      const cancel = this.client.subscribe<Record<string, unknown>>(
        { query: document, variables },
        {
          next: (result) => {
            try {
              value = { result: fieldOf<Value>(result, field) };
            } catch (error) {
              settle({ kind: 'error', error });
            }
          },
          error: (error) => settle({ kind: 'error', error: toError(error) }),
          complete: () =>
            settle(
              value !== undefined
                ? { kind: 'value', value: value.result }
                : { kind: 'error', error: new HerdGraphQLError(`no ${field} in result`, []) },
            ),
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
  if (!result.data || !(field in result.data)) {
    throw new HerdGraphQLError(`no ${field} in result`, ['MISSING_FIELD']);
  }
  return result.data[field] as Value;
}

function toError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }
  if (Array.isArray(error)) {
    return new HerdGraphQLError(
      error
        .map((item) =>
          typeof item === 'object' && item !== null && 'message' in item && typeof item.message === 'string'
            ? item.message
            : String(item),
        )
        .join('; '),
      error.map((item) => {
        if (typeof item !== 'object' || item === null || !('extensions' in item)) {
          return '';
        }
        const extensions = item.extensions;
        return typeof extensions === 'object' &&
          extensions !== null &&
          'code' in extensions &&
          typeof extensions.code === 'string'
          ? extensions.code
          : '';
      }),
    );
  }
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number') {
    return new HerdSocketClosedError(
      error.code,
      'reason' in error && typeof error.reason === 'string' ? error.reason : '',
    );
  }
  return new Error(String(error));
}
