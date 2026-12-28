import type { CharacterType } from '@herd/models';
import type { ClientFailureLogger } from '../diagnostics/client-diagnostics';

export interface HerdBoardConfig {
  url: string;
  characterType: CharacterType;
  logClientFailure?: ClientFailureLogger;
}
