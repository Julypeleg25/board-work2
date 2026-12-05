import type WebSocket from 'ws';

export interface GraphQLContext {
  webSocket?: WebSocket;
  queryCancellationSignal?: AbortSignal;
}
