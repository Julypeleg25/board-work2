import type { Knex } from 'knex';

export interface SqlStatement {
  sql: string;
  bindings: Knex.RawBinding[];
}

export interface QueryRows<TRow> {
  readonly rows: TRow[];
}

export interface SingleQueryRow<TRow> {
  readonly rows: readonly [TRow];
}
