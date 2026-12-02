import type { Knex } from 'knex';
import type { SqlParameter } from './sql-parameters.types';

/**
 * Passes a parameter to Knex without copying arrays: Knex's declarations accept only mutable arrays, while Knex and
 * pg only read them. pg reads an array when the query is sent, after an asynchronous boundary, so the caller must
 * keep it unchanged until the query settles.
 */
export const toKnexBinding = (value: SqlParameter): Knex.RawBinding => value as Knex.RawBinding;

/** Appends values in the same order their placeholders are emitted; one binder per statement. */
export class SqlParameterBinder {
  readonly bindings: Knex.RawBinding[] = [];

  bind(value: SqlParameter): string {
    this.bindings.push(toKnexBinding(value));

    return '?';
  }
}
