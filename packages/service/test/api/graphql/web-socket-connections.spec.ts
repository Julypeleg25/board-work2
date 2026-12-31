import type WebSocket from 'ws';
import { describe, expect, it, vi } from 'vitest';
import { WebSocketConnections } from '../../../src/api/graphql/web-socket-connections';
import { TRY_AGAIN_LATER_CLOSE_CODE } from '../../../src/api/graphql/graphql.constants';
import { createGraphQLWebSocketOptions } from '../../../src/api/graphql/graphql-websocket.options';

const createSocket = () => ({ close: vi.fn() }) as unknown as WebSocket;

describe('WebSocketConnections', () => {
  it('closes every open socket with the "try again later" code, which clients answer by reconnecting', () => {
    const webSocketConnections = new WebSocketConnections();
    const sockets = [createSocket(), createSocket()];
    for (const socket of sockets) webSocketConnections.add(socket);

    webSocketConnections.closeAll('polling is down');

    for (const socket of sockets) {
      expect(socket.close).toHaveBeenCalledExactlyOnceWith(TRY_AGAIN_LATER_CLOSE_CODE, 'polling is down');
    }
  });

  it('does not close a socket that was removed', () => {
    const webSocketConnections = new WebSocketConnections();
    const socket = createSocket();
    webSocketConnections.add(socket);
    webSocketConnections.remove(socket);

    webSocketConnections.closeAll('polling is down');

    expect(socket.close).not.toHaveBeenCalled();
  });

  it('holds a socket from the moment its connection opens until it closes', () => {
    const webSocketConnections = new WebSocketConnections();
    const options = createGraphQLWebSocketOptions(webSocketConnections);
    const openSocket = createSocket();
    const closedSocket = createSocket();
    const connect = options.onConnect as (connection: object) => void;
    const close = options.onClose as (connection: object, closeCode: number) => void;

    connect({ extra: { socket: openSocket } });
    connect({ extra: { socket: closedSocket } });
    close({ extra: { socket: closedSocket } }, 1000);
    webSocketConnections.closeAll('polling is down');

    expect(openSocket.close).toHaveBeenCalledTimes(1);
    expect(closedSocket.close).not.toHaveBeenCalled();
  });
});
