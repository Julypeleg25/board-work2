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

/** Connection state for the UI: `connecting` before the first ack, `reconnecting` after a loss. */
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting';

/**
 * Every herd operation runs over one graphql-ws socket per tab. Entity subscriptions belong to that socket on the
 * server, so queries, mutations and subscriptions all share it.
 */
export interface HerdSocket {
  /** Payloads of `field` until unsubscribed; errors as `HerdGraphQLError`. Resubscribes after a reconnect. */
  subscribe<Value>(document: string, variables: Variables, field: string): Observable<Value>;
  /** One query or mutation; resolves with `data[field]`, fails after the request timeout. */
  execute<Value>(document: string, variables: Variables, field: string, signal?: AbortSignal): Promise<Value>;
  /** Emits after every reconnection (not the first connection): server-side socket state is gone. */
  readonly reconnected$: Observable<void>;
  readonly state$: Observable<ConnectionState>;
  /** Replace uncertain connection-owned state; existing subscriptions reconnect through graphql-ws. */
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
  /** Retrying after this close code cannot succeed. */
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
  /** Longest wait between reconnection attempts (default 30 s; the library's own backoff has no cap). */
  maxRetryDelayMs?: number;
  /** A ping without a pong for this long closes the socket, so a half-open connection is replaced. */
  pongTimeoutMs?: number;
  /** A query or mutation without an answer for this long fails (default 60 s). */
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
    // graphql-ws passes a zero-based retry index.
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
      // graphql-ws calls the sink only after its first await, so nothing below runs before registration finishes.
      // A throwing subscribe registers nothing here; RxJS passes the error to the subscriber.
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
      // graphql-ws calls the sink only after its first await, so `settle` never runs before the registrations below
      // exist. A throwing subscribe registers nothing, and the executor's throw rejects the promise.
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
        // Settled before cancelling, so the request can never stay unresolved.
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

  /**
   * Releases everything the socket owns one microtask after the first call, as before. Cleanup and the cancellations
   * cannot throw; any promise they schedule runs after this step, as it did with one microtask per step.
   */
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
  // A field missing from the data is an error, never `undefined` passed on as a value.
  if (!result.data || !(field in result.data)) {
    throw new HerdGraphQLError(`no ${field} in result`, ['MISSING_FIELD']);
  }
  return result.data[field] as Value;
}

/** graphql-ws reports errors as GraphQL error arrays, close events or plain errors. */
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
