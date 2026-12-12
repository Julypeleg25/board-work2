import type { ClientFailureLogger } from '../diagnostics/client-diagnostics';

export interface HerdBoardConfig {
  url: string;
  logClientFailure?: ClientFailureLogger;
}
