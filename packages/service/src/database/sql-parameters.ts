import type { Knex } from 'knex';

type SqlParameterValue =
  | string
  | number
  | boolean
  | null
  | readonly (string | null)[]
  | readonly number[]
  | readonly boolean[];

export const asKnexBinding = (value: SqlParameterValue): Knex.RawBinding =>
  value as Knex.RawBinding;

export class SqlParameterBinder {
  readonly bindings: Knex.RawBinding[] = [];

  bind(value: SqlParameterValue): string {
    this.bindings.push(asKnexBinding(value));

    return '?';
  }
}
