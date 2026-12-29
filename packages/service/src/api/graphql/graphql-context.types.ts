import type { Extra } from 'graphql-ws/lib/use/ws';
import type WebSocket from 'ws';

export interface GraphQLRequestOrConnection {
  readonly extra?: Extra;
}

export interface GraphQLContext {
  readonly webSocket: WebSocket | undefined;
}
