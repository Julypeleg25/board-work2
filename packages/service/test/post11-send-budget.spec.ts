import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { once } from 'node:events';
import { installWebSocketOutboundLimits, WebSocketOutboundBufferLimits } from '../src/graphql/websocket-outbound-buffer-limits';

afterEach(() => vi.useRealTimers());
it('releases callback-free and options sends, including binary views, exactly once', () => {
  vi.useFakeTimers();
  const send = vi.fn((_data, ...args: unknown[]) => {
    const done = args.at(-1);
    if (typeof done === 'function') done();
  });
  const socket = Object.assign(new EventEmitter(), {
    send,
    bufferedAmount: 0,
    close: vi.fn(),
    terminate: vi.fn(),
  }) as unknown as WebSocket;
  const budget = new WebSocketOutboundBufferLimits(100);
  installWebSocketOutboundLimits(socket, 100, budget);
  socket.send('abc');
  socket.send(new Uint8Array(5), { binary: true });
  const callback = vi.fn();
  socket.send(new DataView(new ArrayBuffer(6)), { binary: true }, callback);
  expect(callback).toHaveBeenCalledOnce();
  expect(send.mock.calls[1][1]).toEqual({ binary: true });
  expect(budget.pendingBytes).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  socket.emit('close');
  expect(budget.pendingBytes).toBe(0);
});

it('counts binary bytes and releases stalled or throwing sends', async () => {
  vi.useFakeTimers();
  const send = vi.fn();
  const socket = Object.assign(new EventEmitter(), {
    send,
    bufferedAmount: 0,
    close: vi.fn(),
    terminate: vi.fn(),
  }) as unknown as WebSocket;
  const budget = new WebSocketOutboundBufferLimits(100);
  installWebSocketOutboundLimits(socket, 10, budget, 20);
  socket.terminate = vi.fn(() => socket.emit('close'));
  expect(() => socket.send(new ArrayBuffer(11))).toThrow('socket outbound');
  expect(() => socket.send(new SharedArrayBuffer(11))).toThrow('socket outbound');
  expect(() => socket.send(new Blob(['x'.repeat(11)]))).toThrow('socket outbound');
  expect(() => socket.send({ valueOf: () => 'unmetered' })).toThrow('known byte size');
  socket.send(new Uint16Array(3));
  socket.send(0);
  expect(budget.pendingBytes).toBe(7);
  await vi.advanceTimersByTimeAsync(20);
  expect(budget.pendingBytes).toBe(0);
  expect(socket.terminate).toHaveBeenCalledOnce();
  send.mockImplementationOnce(() => {
    throw new Error('native enqueue failed');
  });
  expect(() => socket.send('fail')).toThrow('native enqueue failed');
  expect(budget.pendingBytes).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('releases real ws callback-free sends after native completion', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  if (typeof address === 'string' || !address) throw new Error('missing port');
  const connected = once(server, 'connection');
  const client = new WebSocket(`ws://127.0.0.1:${address.port}`);
  const [peer] = await connected;
  const budget = new WebSocketOutboundBufferLimits(100);
  installWebSocketOutboundLimits(peer, 100, budget);
  try {
    for (const [payload, bytes] of [
      ['abc', 3], [0, 1], ['é💥', 6],
      [new SharedArrayBuffer(3), 3], [new Blob(['abc']), 3],
      [[Buffer.from('ab'), new Uint8Array([99])], 3],
    ] as const) {
      const received = once(client, 'message');
      peer.send(payload);
      const [data] = await received;
      expect(data.byteLength).toBe(bytes);
      expect(budget.pendingBytes).toBe(0);
    }
  } finally {
    client.terminate();
    peer.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('keeps timed-out native sends charged until close and ignores a late completion', async () => {
  vi.useFakeTimers();
  let complete: (() => void) | undefined;
  const socket = Object.assign(new EventEmitter(), {
    bufferedAmount: 0,
    send: (_data, callback: () => void) => { complete = callback; },
    close: vi.fn(), terminate: vi.fn(),
  }) as unknown as WebSocket;
  const budget = new WebSocketOutboundBufferLimits(100);
  installWebSocketOutboundLimits(socket, 100, budget, 20);
  socket.send('abc');
  await vi.advanceTimersByTimeAsync(20);
  expect(socket.terminate).toHaveBeenCalledOnce();
  expect(budget.pendingBytes).toBe(3);
  socket.emit('close');
  expect(budget.pendingBytes).toBe(0);
  complete?.();
  expect(budget.pendingBytes).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects invalid reservations and releases before invoking a throwing caller callback', () => {
  const budget = new WebSocketOutboundBufferLimits(100);
  for (const bytes of [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => budget.reserve(bytes)).toThrow(RangeError);
  }
  const socket = Object.assign(new EventEmitter(), {
    bufferedAmount: 0,
    send: (_data, callback: () => void) => callback(),
    close: vi.fn(), terminate: vi.fn(),
  }) as unknown as WebSocket;
  installWebSocketOutboundLimits(socket, 100, budget);
  expect(() => socket.send('abc', () => { throw new Error('caller failed'); })).toThrow('caller failed');
  expect(budget.pendingBytes).toBe(0);
});
