import type { Knex } from 'knex';
import type { QueryRows, SqlStatement } from './sql.types';

export const fetchRows = async <TRow>(database: Knex, statement: SqlStatement): Promise<TRow[]> => {
  const { rows } = await database.raw<QueryRows<TRow>>(
    statement.sql,
    statement.bindings as Knex.RawBinding[],
  );

  return rows;
};
