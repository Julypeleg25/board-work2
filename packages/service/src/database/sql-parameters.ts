import type { Knex } from 'knex';

type SqlParameterValue =
  | string
  | number
  | boolean
  | null
  | readonly (string | null)[]
  | readonly number[]
  | readonly boolean[];

/**
 * Adapts readonly parameter values to Knex's binding types without copying.
 * Referenced arrays must remain unchanged until the query settles.
 */
export const asKnexBinding = (value: SqlParameterValue): Knex.RawBinding =>
  value as Knex.RawBinding;

/** Appends values in the same order their placeholders are emitted; one binder per statement. */
export class SqlParameterBinder {
  readonly bindings: Knex.RawBinding[] = [];

  bind(value: SqlParameterValue): string {
    this.bindings.push(asKnexBinding(value));

    return '?';
  }
}
