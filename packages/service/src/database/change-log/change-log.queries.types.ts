export interface ChangeLogRow {
  readonly kind: number;
  readonly eagle_id: string;
  readonly operation: string;
  readonly keys: string[];
  readonly impact: number;
  readonly changed_fields: string[] | null;
  readonly source_table: string | null;
  readonly detection_delay_seconds: number;
}
