import type { WalPosition } from '../wal/wal-position.types';
import type { AFFECTED_RESULT, CHANGE_KIND, CHANGE_OPERATION } from './change-event.constants';

export type ChangeKind = (typeof CHANGE_KIND)[keyof typeof CHANGE_KIND];
export type AffectedResult = (typeof AFFECTED_RESULT)[keyof typeof AFFECTED_RESULT];
export type ChangeOperation = (typeof CHANGE_OPERATION)[keyof typeof CHANGE_OPERATION];

export interface ChangeEvent {
  readonly kind: ChangeKind;
  readonly entityId: string;
  readonly operation: ChangeOperation;
  readonly changeKeys: readonly string[];
  /** The kinds of result the change can affect, decoded from the stored `impact` bits. */
  readonly affectedResults: readonly AffectedResult[];
  /** Null when the changed fields were not recorded, including every inserted or deleted flat row: assume any. */
  readonly changedFields: readonly string[] | null;
  readonly sourceTable: string | null;
}

/** Database changes sent to listeners by one read, and the WAL position any read reflecting them must include. */
export interface ChangeBatch {
  readonly changes: readonly ChangeEvent[];
  readonly requiredWalPosition: WalPosition;
}
