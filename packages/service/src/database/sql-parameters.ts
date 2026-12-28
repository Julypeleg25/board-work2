import type { Knex } from 'knex';
import type { SqlParameterValue } from './sql.types';

export const asKnexBinding = (value: SqlParameterValue): Knex.RawBinding => value as Knex.RawBinding;

export class SqlParameterBinder {
  readonly bindings: Knex.RawBinding[] = [];

  bind(value: SqlParameterValue): string {
    this.bindings.push(asKnexBinding(value));

    return '?';
  }
}
