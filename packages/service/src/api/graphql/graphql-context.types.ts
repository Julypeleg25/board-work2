import type WebSocket from 'ws';

export interface GraphQLContext {
  readonly socket?: WebSocket;
  readonly queryAbortSignal?: AbortSignal;
}
