import type { ClientDiagnosticSink } from '../diagnostics/client-diagnostics';

export interface HerdBoardConfig {
  /** One lab WebSocket endpoint; the application configures its endpoint directly. */
  /** The service's graphql-ws endpoint, e.g. `ws://host:3000/graphql`. */
  url: string;
  diagnostics?: ClientDiagnosticSink;
}
