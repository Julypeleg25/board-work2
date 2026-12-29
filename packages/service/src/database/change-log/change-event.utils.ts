import type { ChangeEvent } from './change-event.types';

export const hasQueryImpact = (change: ChangeEvent, queryImpact: number): boolean =>
  (change.queryImpact & queryImpact) !== 0;
