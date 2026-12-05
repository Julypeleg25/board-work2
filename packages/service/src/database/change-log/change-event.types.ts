import type { WalPosition } from '../wal/wal-position.types';
import type { AFFECTED_QUERY_TYPE, CHANGE_KIND, CHANGE_OPERATION } from './change-event.constants';

export type ChangeKind = (typeof CHANGE_KIND)[keyof typeof CHANGE_KIND];
export type AffectedQueryType = (typeof AFFECTED_QUERY_TYPE)[keyof typeof AFFECTED_QUERY_TYPE];
export type ChangeOperation = (typeof CHANGE_OPERATION)[keyof typeof CHANGE_OPERATION];

/** Application representation of a row from `board.change_log`. */
export interface ChangeEvent {
  readonly kind: ChangeKind;
  readonly entityId: string;
  readonly operation: ChangeOperation;
  readonly changeKeys: readonly string[];
  /** Query types this change can affect, decoded from the stored `impact` bits. */
  readonly affectedQueryTypes: readonly AffectedQueryType[];
  /** Null when the changed fields were not recorded, including every inserted or deleted flat row: assume any. */
  readonly changedFields: readonly string[] | null;
  readonly sourceTable: string | null;
}

/** Database changes delivered in one notification, plus the WAL position a read reflecting them must include. */
export interface DatabaseChangeNotification {
  readonly changes: readonly ChangeEvent[];
  readonly requiredWalPosition: WalPosition;
}
