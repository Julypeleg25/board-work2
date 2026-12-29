import type { Knex } from 'knex';

// Knex reads a question mark as a value placeholder, so each one in the SQL text is escaped.
export const runSqlText = async (database: Knex, sql: string): Promise<void> => {
  await database.raw(sql.replaceAll('?', '\\?'));
};
