/** The `board.change_log` columns the service reads. */
export interface ChangeLogRow {
  readonly kind: number;
  readonly eagle_id: string;
  readonly operation: string;
  readonly keys: string[];
  readonly impact: number;
  readonly changed_fields: string[] | null;
  readonly source_table: string | null;
}

export interface ChangeLogReadStateRow {
  readonly read_position: string;
  readonly has_missed_changes: boolean;
}
