export type FlatRowValues = Readonly<Record<string, unknown>>;

export type FlatRowValuesByEagleId = Readonly<Record<string, FlatRowValues>>;

export interface ExpectedEagleChanges {
  readonly flatRows?: FlatRowValuesByEagleId;
  readonly entityEagleIds?: readonly string[];
}

export interface Notice {
  readonly kind: number;
  readonly changedId: string;
  readonly operation: string;
  readonly keys: readonly string[];
  readonly impact: number;
  readonly sourceTable: string | null;
}

export interface SqlStatement {
  readonly text: string;
  readonly bindings: readonly unknown[];
}

export interface SourceChange {
  readonly name: string;
  readonly preparation?: string;
  readonly statement: SqlStatement;
}

export interface ColumnChange extends SourceChange {
  readonly table: string;
  readonly column: string;
}

export type EagleChange<TChange extends SourceChange> = TChange & ExpectedEagleChanges;

export interface NoticeChange extends SourceChange {
  readonly notices: readonly Notice[];
}

export interface LoggedEagleChange {
  readonly eagleId: string;
  readonly impact: number;
  readonly changedFields: string[] | null;
}

export interface LastSequence {
  readonly sequence: string;
}

export interface FlatRowColumn {
  readonly name: string;
}

export interface TriggerSource {
  readonly table: string;
  readonly source: string;
}
