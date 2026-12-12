import type { Selection } from '@herd/contract';

export interface SharedBoardSelection {
  readonly selectionHash: string;
  readonly selection: Readonly<Selection>;
  queryCount: number;
}
