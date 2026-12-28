import type { Knex } from 'knex';

export type SqlParameterValue =
  string | number | boolean | null | readonly (string | null)[] | readonly number[] | readonly boolean[];

export interface SqlStatement {
  sql: string;
  bindings: Knex.RawBinding[];
}

export interface QueryRows<TRow> {
  readonly rows: TRow[];
}
