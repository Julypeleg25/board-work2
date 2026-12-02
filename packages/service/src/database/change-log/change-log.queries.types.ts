/** The `board.change_log` columns the service reads. */
export interface ChangeLogRow {
  kind: number;
  eagle_id: string;
  operation: string;
  keys: string[];
  impact: number;
  changed_fields: string[] | null;
  source_table: string | null;
}

export interface ChangeLogStateRow {
  read_position: string;
  reset_required: boolean;
}

export interface DeletedChangeLogCountRow {
  readonly deleted_row_count: string;
}
