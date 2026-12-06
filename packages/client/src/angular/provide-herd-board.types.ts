import type { ClientDiagnosticSink } from '../diagnostics/client-diagnostics';

export interface HerdBoardConfig {
  url: string;
  diagnostics?: ClientDiagnosticSink;
}
