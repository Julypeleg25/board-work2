import type { CHANGE_KIND } from './change-event.constants';

export type ChangeKind = (typeof CHANGE_KIND)[keyof typeof CHANGE_KIND];

export interface ChangeEvent {
  readonly kind: ChangeKind;
  readonly entityId: string;
  readonly changeKeys: readonly string[];
  readonly queryImpact: number;
  readonly changedFields: readonly string[] | null;
  readonly sourceTable: string | null;
}

export interface DatabaseChangeNotification {
  readonly changes: readonly ChangeEvent[];
}
