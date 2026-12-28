import type { Knex } from 'knex';

export const runSqlFile = async (database: Knex, sql: string): Promise<void> => {
  await database.raw(sql.replaceAll('?', '\\?'));
};
