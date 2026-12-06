import type { WalPosition } from '../wal/wal-position.types';
import type { AFFECTED_QUERY_TYPE, CHANGE_KIND, CHANGE_OPERATION } from './change-event.constants';

export type ChangeKind = (typeof CHANGE_KIND)[keyof typeof CHANGE_KIND];
export type AffectedQueryType = (typeof AFFECTED_QUERY_TYPE)[keyof typeof AFFECTED_QUERY_TYPE];
export type ChangeOperation = (typeof CHANGE_OPERATION)[keyof typeof CHANGE_OPERATION];

export interface ChangeEvent {
  readonly kind: ChangeKind;
  readonly entityId: string;
  readonly operation: ChangeOperation;
  readonly changeKeys: readonly string[];
  readonly affectedQueryTypes: readonly AffectedQueryType[];
  readonly changedFields: readonly string[] | null;
  readonly sourceTable: string | null;
}

export interface DatabaseChangeNotification {
  readonly changes: readonly ChangeEvent[];
  readonly requiredWalPosition: WalPosition;
}
