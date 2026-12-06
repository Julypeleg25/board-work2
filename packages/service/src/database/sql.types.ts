import type { Knex } from 'knex';

export interface SqlStatement {
  sql: string;
  bindings: Knex.RawBinding[];
}
