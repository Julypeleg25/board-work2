import { describe, expect, it, vi } from 'vitest';
import { WebSocketOperationLimits, createWebSocketOperationLimitHooks } from '../src/graphql/websocket-operation-limits';
import { SocketLifecycle } from '../src/graphql/socket-lifecycle';
import { openSockets } from '../src/common/metrics';

describe('Part 10 socket lifecycle', () => {
  it('does not double count repeated connect or close callbacks', async () => {
    const budget = new WebSocketOperationLimits(2, 1);
    const hooks = createWebSocketOperationLimitHooks(budget, new SocketLifecycle());
    const ctx = { extra: { socket: {} } };
    const before = (await openSockets.get()).values[0]?.value ?? 0;
    expect(hooks.onConnect(ctx)).toBe(true);
    expect(hooks.onConnect(ctx)).toBe(true);
    expect((await openSockets.get()).values[0].value).toBe(before + 1);
    hooks.onClose(ctx);
    hooks.onClose(ctx);
    expect((await openSockets.get()).values[0].value).toBe(before);
    expect(budget.isConnected(ctx.extra.socket)).toBe(false);
  });

  it('reports owner failures while still cleaning other owners, even if diagnostics throws', () => {
    const error = new Error('owner failed');
    const report = vi.fn(() => {
      throw new Error('diagnostics failed');
    });
    const lifecycle = new SocketLifecycle(report);
    const clean = vi.fn();
    lifecycle.onClose(() => {
      throw error;
    });
    lifecycle.onClose(clean);
    const socket = {};
    lifecycle.closed(socket);
    expect(report).toHaveBeenCalledWith(error);
    expect(clean).toHaveBeenCalledWith(socket);
    expect(lifecycle.cleanupFailures).toBe(1);
  });
});
