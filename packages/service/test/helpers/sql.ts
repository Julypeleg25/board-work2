import type { SqlStatement } from '../../src/database/sql.types';

export const countPlaceholders = (sql: string): number => sql.split('?').length - 1;

export const expectOneBindingPerPlaceholder = (statement: SqlStatement): void => {
  if (countPlaceholders(statement.sql) !== statement.bindings.length) {
    throw new Error(
      `SQL has ${countPlaceholders(statement.sql)} placeholders but ${statement.bindings.length} bindings`,
    );
  }
};
