export type SqlParameterValue =
  string | number | boolean | null | readonly (string | null)[] | readonly number[] | readonly boolean[];

export interface SqlStatement {
  readonly sql: string;
  readonly bindings: readonly SqlParameterValue[];
}

export interface QueryRows<TRow> {
  readonly rows: TRow[];
}
