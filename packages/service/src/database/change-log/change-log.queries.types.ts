export interface ChangeLogRow {
  readonly sequence: string;
  readonly kind: number;
  readonly eagle_id: string;
  readonly keys: string[];
  readonly impact: number;
  readonly changed_fields: string[] | null;
  readonly source_table: string | null;
}

export interface OldestOpenTransactionRow {
  readonly oldest_open_transaction_id: string;
}
