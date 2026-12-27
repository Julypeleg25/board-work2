import type WebSocket from 'ws';

export interface GraphQLWebSocketServerOptions extends WebSocket.ServerOptions {
  readonly closeTimeout: number;
}

export interface GraphQLWebSocketContext {
  readonly webSocket: WebSocket;
}
