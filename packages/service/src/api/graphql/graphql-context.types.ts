import type WebSocket from 'ws';

export interface GraphQLWebSocketConnection {
  readonly socket: WebSocket;
}

export interface GraphQLRequestOrConnection {
  readonly extra?: GraphQLWebSocketConnection;
}

export interface GraphQLContext {
  readonly webSocket: WebSocket | undefined;
}
