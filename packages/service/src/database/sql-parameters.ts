import type { SqlParameterValue } from './sql.types';

export class SqlParameterBinder {
  readonly bindings: SqlParameterValue[] = [];

  bind(value: SqlParameterValue): string {
    this.bindings.push(value);

    return '?';
  }
}
