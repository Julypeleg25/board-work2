// A minimal graphql-ws (graphql-transport-ws) client for k6: one socket per simulated client, any number of
// operations on it. Both systems speak this protocol on /graphql.
//
// Payloads can be large (a board tree of 5,000 leaves is hundreds of KB) and arrive often, so messages are routed by
// the envelope prefix (`{"id":"…","type":"…"`) and payloads are parsed only by the operations that need them; k6's
// own CPU must not become the bottleneck being measured.
import { WebSocket } from 'k6/websockets';
import { setTimeout, clearTimeout } from 'k6/timers';

const ENVELOPE = /^\{"id":"([^"]+)","type":"(\w+)"/;

/** Parses the `payload` of a raw `next` message. */
export function payloadOf(raw) {
  return JSON.parse(raw).payload;
}

export class GqlSocket {
  /**
   * @param {string} url ws://host:port/graphql
   * @param {object} connectionParams sent with connection_init
   * @param {(socket: GqlSocket) => void} onReady called after connection_ack
   * @param {{ onError?: (e) => void, onClose?: (code) => void, onMessage?: (bytes: number) => void }} hooks
   */
  constructor(url, connectionParams, onReady, hooks = {}) {
    this.ops = new Map();
    this.nextId = 1;
    this.closed = false;
    this.hooks = hooks;
    this.onReady = onReady;
    this.openedAt = Date.now();
    this.ws = new WebSocket(url, 'graphql-transport-ws');
    this.ws.onopen = () => this.send({ type: 'connection_init', payload: connectionParams });
    this.ws.onmessage = (event) => this.receive(event.data);
    this.ws.onerror = (event) =>
      hooks.onError && hooks.onError(String((event && event.error) || 'socket error'));
    this.ws.onclose = (event) => {
      this.closed = true;
      if (hooks.onClose) hooks.onClose(event && event.code);
    };
  }

  send(message) {
    if (!this.closed) this.ws.send(JSON.stringify(message));
  }

  receive(raw) {
    if (this.hooks.onMessage) this.hooks.onMessage(raw.length);
    const envelope = ENVELOPE.exec(raw.slice(0, 64));
    let operationId;
    let type;
    if (envelope) {
      operationId = envelope[1];
      type = envelope[2];
    } else {
      let message;
      try {
        message = JSON.parse(raw);
      } catch (parseError) {
        return;
      }
      operationId = message.id;
      type = message.type;
    }
    switch (type) {
      case 'connection_ack':
        this.ackAt = Date.now();
        this.onReady(this);
        return;
      case 'ping':
        this.send({ type: 'pong' });
        return;
      case 'next': {
        const operation = this.ops.get(operationId);
        if (operation) operation.onNext(raw);
        return;
      }
      case 'error': {
        const operation = this.ops.get(operationId);
        this.ops.delete(operationId);
        if (operation) operation.onError(raw);
        return;
      }
      case 'complete': {
        const operation = this.ops.get(operationId);
        this.ops.delete(operationId);
        if (operation && operation.onComplete) operation.onComplete();
        return;
      }
      default:
    }
  }

  /** Starts an operation; `onNext` receives the raw message. Returns a function that stops it. */
  operate(query, variables, { onNext, onError, onComplete }) {
    const operationId = String(this.nextId++);
    this.ops.set(operationId, { onNext, onError: onError || (() => {}), onComplete });
    this.send({ id: operationId, type: 'subscribe', payload: { query, variables } });
    return () => {
      if (this.ops.delete(operationId)) this.send({ id: operationId, type: 'complete' });
    };
  }

  /** One query or mutation over the socket: resolves with the parsed payload, rejects on error or timeout. */
  request(query, variables, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      let done = false;
      let stop;
      const finish = (settleRequest, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (stop) stop();
        settleRequest(value);
      };
      const timer = setTimeout(() => finish(reject, 'timeout'), timeoutMs);
      stop = this.operate(query, variables, {
        onNext: (raw) => {
          const payload = payloadOf(raw);
          if (payload.errors) finish(reject, JSON.stringify(payload.errors).slice(0, 200));
          else finish(resolve, payload.data);
        },
        onError: (raw) => finish(reject, String(raw).slice(0, 200)),
        onComplete: () => finish(reject, 'completed without a result'),
      });
      if (done) stop();
    });
  }

  close() {
    if (!this.closed) this.ws.close();
    this.closed = true;
  }
}
